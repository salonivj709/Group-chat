const crypto = require("crypto");
const path = require("path");
const db = require("../config/db");
const { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand } = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const REGION = process.env.AWS_REGION;
const BUCKET = process.env.AWS_S3_BUCKET;
const URL_TTL_SECONDS = Number(process.env.MEDIA_URL_TTL_SECONDS) || 3600;

let s3Client;
function getS3Client() {
  if (!REGION || !BUCKET) {
    const error = new Error("AWS_REGION and AWS_S3_BUCKET must be configured in backend/.env.");
    error.status = 503;
    throw error;
  }
  if (!s3Client) {
    // The AWS SDK automatically uses environment credentials or the EC2 IAM role.
    s3Client = new S3Client({ region: REGION });
  }
  return s3Client;
}

exports.deleteUploadedObject = async (userId, key) => {
  if (typeof key !== "string" || !key.startsWith(`uploads/${Number(userId)}/`)) return;
  const { DeleteObjectCommand } = require("@aws-sdk/client-s3");
  await getS3Client().send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
};

function safeFileName(originalName) {
  const base = path.basename(String(originalName || "file"))
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(-100) || "file";
  return base;
}

exports.uploadMedia = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "Choose a file to upload." });
    }

    const client = getS3Client();
    const userId = Number(req.user.id);
    const fileName = safeFileName(req.file.originalname);
    const key = `uploads/${userId}/${Date.now()}-${crypto.randomUUID()}-${fileName}`;

    await client.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: req.file.buffer,
      ContentType: req.file.mimetype,
      ContentLength: req.file.size,
      Metadata: { uploadedby: String(userId) }
    }));

    const url = await getSignedUrl(client, new GetObjectCommand({
      Bucket: BUCKET,
      Key: key,
      ResponseContentType: req.file.mimetype,
      ResponseContentDisposition: `inline; filename="${fileName.replace(/"/g, "")}"`
    }), { expiresIn: URL_TTL_SECONDS });

    return res.status(201).json({
      success: true,
      message: "Media uploaded successfully.",
      media: {
        key,
        url,
        fileName,
        mimeType: req.file.mimetype,
        size: req.file.size,
        expiresIn: URL_TTL_SECONDS
      }
    });
  } catch (error) {
    console.error("Media upload error:", error);
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : "Unable to upload media to Amazon S3. Check AWS configuration and permissions."
    });
  }
};

exports.createMediaMessage = async (userId, media) => {
  const [users] = await db.execute("SELECT name FROM users WHERE id = ? LIMIT 1", [Number(userId)]);
  if (!users.length) { const error = new Error("Authenticated user was not found."); error.status = 401; throw error; }
  const client = getS3Client();
  const key = typeof media?.key === "string" ? media.key : "";
  if (!key.startsWith(`uploads/${Number(userId)}/`)) {
    const error = new Error("This uploaded file does not belong to your account.");
    error.status = 400;
    throw error;
  }

  // Confirm the object really exists before broadcasting or saving a chat message.
  let objectMetadata;
  try {
    objectMetadata = await client.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
  } catch (headError) {
    console.error("Uploaded S3 object could not be found:", headError.name);
    const error = new Error("The uploaded file was not found in S3. Please upload it again.");
    error.status = 400;
    throw error;
  }

  // Do not trust MIME type or file size supplied in the Socket.IO payload.
  // Read the values stored by the authenticated upload endpoint from S3.
  if (String(objectMetadata.Metadata?.uploadedby || "") !== String(userId)) {
    const error = new Error("You do not have permission to share this uploaded file.");
    error.status = 403;
    throw error;
  }

  const verifiedMimeType = String(objectMetadata.ContentType || "application/octet-stream").slice(0, 100);
  const verifiedSize = Number(objectMetadata.ContentLength) || 0;
  const verifiedFileName = safeFileName(media.fileName);

  const url = await getSignedUrl(client, new GetObjectCommand({
    Bucket: BUCKET,
    Key: key,
    ResponseContentType: verifiedMimeType,
    ResponseContentDisposition: `inline; filename="${verifiedFileName.replace(/"/g, "")}"`
  }), { expiresIn: URL_TTL_SECONDS });

  return {
    id: crypto.randomUUID(),
    userId: Number(userId),
    senderId: Number(userId),
    senderName: users[0].name,
    type: "media",
    key,
    url,
    fileName: verifiedFileName,
    mimeType: verifiedMimeType,
    size: verifiedSize,
    createdAt: new Date().toISOString(),
    expiresIn: URL_TTL_SECONDS
  };
};


// Group media is persisted as well, so attachments remain visible after refresh.
exports.ensureGroupMediaTable = async () => {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS group_media_messages (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      sender_id INT UNSIGNED NOT NULL,
      s3_key VARCHAR(1024) NOT NULL,
      file_name VARCHAR(255) NOT NULL,
      mime_type VARCHAR(100) NOT NULL,
      file_size BIGINT UNSIGNED NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      INDEX idx_group_media_created_at (created_at)
    )
  `);
};

exports.saveGroupMediaMessage = async (senderId, media) => {
  const safeSenderId = Number(senderId);
  const key = typeof media?.key === "string" ? media.key : "";
  if (!key.startsWith(`uploads/${safeSenderId}/`)) {
    const error = new Error("This uploaded file does not belong to your account.");
    error.status = 400;
    throw error;
  }

  const [result] = await db.execute(
    `INSERT INTO group_media_messages
      (sender_id, s3_key, file_name, mime_type, file_size)
     VALUES (?, ?, ?, ?, ?)`,
    [safeSenderId, key, safeFileName(media.fileName),
      String(media.mimeType || "application/octet-stream").slice(0, 100), Number(media.size) || 0]
  );

  const [rows] = await db.execute(
    `SELECT gm.id, gm.sender_id AS userId, u.name AS senderName,
            gm.s3_key AS \`key\`, gm.file_name AS fileName,
            gm.mime_type AS mimeType, gm.file_size AS size, gm.created_at AS createdAt
     FROM group_media_messages gm
     INNER JOIN users u ON u.id = gm.sender_id
     WHERE gm.id = ? LIMIT 1`,
    [result.insertId]
  );
  return buildGroupMediaMessage(rows[0]);
};

async function buildGroupMediaMessage(row) {
  const client = getS3Client();
  const fileName = safeFileName(row.fileName);
  const url = await getSignedUrl(client, new GetObjectCommand({
    Bucket: BUCKET, Key: row.key,
    ResponseContentType: String(row.mimeType || "application/octet-stream").slice(0, 100),
    ResponseContentDisposition: `inline; filename="${fileName.replace(/"/g, "")}"`
  }), { expiresIn: URL_TTL_SECONDS });
  return {
    id: `group-media-${row.id}`, userId: Number(row.userId),
    senderId: Number(row.userId), senderName: row.senderName,
    type: "media", key: row.key, url, fileName, mimeType: row.mimeType,
    size: Number(row.size) || 0,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
    expiresIn: URL_TTL_SECONDS
  };
}

exports.getGroupMediaHistory = async () => {
  const [rows] = await db.execute(
    `SELECT gm.id, gm.sender_id AS userId, u.name AS senderName,
            gm.s3_key AS \`key\`, gm.file_name AS fileName,
            gm.mime_type AS mimeType, gm.file_size AS size, gm.created_at AS createdAt
     FROM group_media_messages gm
     INNER JOIN users u ON u.id = gm.sender_id
     ORDER BY gm.created_at ASC, gm.id ASC`
  );
  return Promise.all(rows.map(buildGroupMediaMessage));
};

// Personal media is stored separately from text messages so images/files remain
// part of the conversation history even when the recipient is offline.
exports.ensurePersonalMediaTable = async () => {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS personal_media_messages (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      sender_id INT UNSIGNED NOT NULL,
      receiver_id INT UNSIGNED NOT NULL,
      s3_key VARCHAR(1024) NOT NULL,
      file_name VARCHAR(255) NOT NULL,
      mime_type VARCHAR(100) NOT NULL,
      file_size BIGINT UNSIGNED NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      INDEX idx_personal_media_sender_receiver (sender_id, receiver_id),
      INDEX idx_personal_media_receiver_sender (receiver_id, sender_id)
    )
  `);
};

async function buildPersonalMediaMessage(row) {
  const client = getS3Client();
  const fileName = safeFileName(row.fileName);
  const url = await getSignedUrl(client, new GetObjectCommand({
    Bucket: BUCKET,
    Key: row.key,
    ResponseContentType: String(row.mimeType || "application/octet-stream").slice(0, 100),
    ResponseContentDisposition: `inline; filename="${fileName.replace(/"/g, "")}"`
  }), { expiresIn: URL_TTL_SECONDS });

  return {
    id: `media-${row.id}`,
    senderId: Number(row.senderId),
    senderName: row.senderName,
    recipientId: Number(row.recipientId),
    type: "media",
    key: row.key,
    url,
    fileName,
    mimeType: row.mimeType,
    size: Number(row.size) || 0,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
    expiresIn: URL_TTL_SECONDS
  };
}

exports.savePersonalMediaMessage = async (senderId, recipientId, media) => {
  const safeSenderId = Number(senderId);
  const safeRecipientId = Number(recipientId);
  if (!Number.isSafeInteger(safeRecipientId) || safeRecipientId <= 0 || safeRecipientId === safeSenderId) {
    const error = new Error("Choose a valid recipient for this personal media.");
    error.status = 400;
    throw error;
  }

  const key = typeof media?.key === "string" ? media.key : "";
  if (!key.startsWith(`uploads/${safeSenderId}/`)) {
    const error = new Error("This uploaded file does not belong to your account.");
    error.status = 400;
    throw error;
  }

  const [result] = await db.execute(
    `INSERT INTO personal_media_messages
      (sender_id, receiver_id, s3_key, file_name, mime_type, file_size)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      safeSenderId,
      safeRecipientId,
      key,
      safeFileName(media.fileName),
      String(media.mimeType || "application/octet-stream").slice(0, 100),
      Number(media.size) || 0
    ]
  );

  const [rows] = await db.execute(
    `SELECT pm.id, pm.sender_id AS senderId, sender.name AS senderName,
            pm.receiver_id AS recipientId, pm.s3_key AS \`key\`,
            pm.file_name AS fileName, pm.mime_type AS mimeType,
            pm.file_size AS size, pm.created_at AS createdAt
     FROM personal_media_messages pm
     INNER JOIN users sender ON sender.id = pm.sender_id
     WHERE pm.id = ? LIMIT 1`,
    [result.insertId]
  );
  return buildPersonalMediaMessage(rows[0]);
};

exports.getPersonalMediaHistory = async (userId, recipientId) => {
  const [rows] = await db.execute(
    `SELECT pm.id, pm.sender_id AS senderId, sender.name AS senderName,
            pm.receiver_id AS recipientId, pm.s3_key AS \`key\`,
            pm.file_name AS fileName, pm.mime_type AS mimeType,
            pm.file_size AS size, pm.created_at AS createdAt
     FROM personal_media_messages pm
     INNER JOIN users sender ON sender.id = pm.sender_id
     WHERE (pm.sender_id = ? AND pm.receiver_id = ?)
        OR (pm.sender_id = ? AND pm.receiver_id = ?)
     ORDER BY pm.created_at ASC, pm.id ASC`,
    [Number(userId), Number(recipientId), Number(recipientId), Number(userId)]
  );

  return Promise.all(rows.map(buildPersonalMediaMessage));
};
