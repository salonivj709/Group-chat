require("dotenv").config();
const db = require("../config/db");
const { archiveOldMessages } = require("./messageArchiveService");

archiveOldMessages()
  .then(result => {
    console.log("Manual archive result:", result);
    process.exitCode = 0;
  })
  .catch(error => {
    console.error("Manual archive failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.end();
  });
