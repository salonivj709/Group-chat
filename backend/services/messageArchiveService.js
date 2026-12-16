const db = require("../config/db");

const DEFAULT_RETENTION_DAYS = 1;
const DEFAULT_BATCH_SIZE = 500;

let archiveInProgress = false;

async function ensureArchiveTable() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS ArchivedChat (
      id BIGINT UNSIGNED NOT NULL,
      user_id INT UNSIGNED NOT NULL,
      message VARCHAR(2000) NOT NULL,
      created_at TIMESTAMP NOT NULL,
      archived_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      INDEX idx_archived_chat_created_at (created_at),
      INDEX idx_archived_chat_user_created (user_id, created_at)
    ) ENGINE=InnoDB
  `);
}

/**
 * Moves old group-chat messages to ArchivedChat in small transactions.
 * A row is deleted from messages only after its archive insert succeeds.
 */
async function archiveOldMessages(options = {}) {
  if (archiveInProgress) {
    return { skipped: true, archived: 0, message: "An archive run is already in progress." };
  }

  archiveInProgress = true;
  const retentionDays = Math.max(1, Number(options.retentionDays || process.env.ARCHIVE_RETENTION_DAYS || DEFAULT_RETENTION_DAYS));
  const batchSize = Math.min(2000, Math.max(1, Number(options.batchSize || process.env.ARCHIVE_BATCH_SIZE || DEFAULT_BATCH_SIZE)));
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  let totalArchived = 0;

  try {
    await ensureArchiveTable();

    while (true) {
      const connection = await db.getConnection();
      try {
        await connection.beginTransaction();

        const [rows] = await connection.execute(
          `SELECT id, user_id, message, created_at
           FROM messages
           WHERE created_at < ?
           ORDER BY created_at ASC, id ASC
           LIMIT ?
           FOR UPDATE`,
          [cutoff, batchSize]
        );

        if (rows.length === 0) {
          await connection.commit();
          break;
        }

        const placeholders = rows.map(() => "(?, ?, ?, ?, CURRENT_TIMESTAMP)").join(", ");
        const values = [];
        for (const row of rows) {
          values.push(row.id, row.user_id, row.message, row.created_at);
        }

        await connection.execute(
          `INSERT IGNORE INTO ArchivedChat
             (id, user_id, message, created_at, archived_at)
           VALUES ${placeholders}`,
          values
        );

        const ids = rows.map(row => row.id);
        const idPlaceholders = ids.map(() => "?").join(", ");
        const [deleteResult] = await connection.execute(
          `DELETE FROM messages WHERE id IN (${idPlaceholders})`,
          ids
        );

        await connection.commit();
        totalArchived += deleteResult.affectedRows;
        if (rows.length < batchSize) break;
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    }

    console.log(
      `[message-archive] Completed. Moved ${totalArchived} message(s) older than ${retentionDays} day(s) to ArchivedChat.`
    );
    return { skipped: false, archived: totalArchived, cutoff };
  } catch (error) {
    console.error("[message-archive] Failed; active messages were not intentionally removed:", error);
    throw error;
  } finally {
    archiveInProgress = false;
  }
}

module.exports = { ensureArchiveTable, archiveOldMessages };
