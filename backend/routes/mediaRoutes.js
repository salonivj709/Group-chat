const express = require("express");
const multer = require("multer");
const router = express.Router();
const authMiddleware = require("../middleware/authMiddleware");
const mediaController = require("../controllers/mediaController");

const MAX_FILE_SIZE = 20 * 1024 * 1024;
const allowedMimeTypes = new Set([
  // Images
  "image/jpeg", "image/png", "image/gif", "image/webp",
  // Video
  "video/mp4", "video/webm", "video/quicktime", "video/x-msvideo", "video/x-matroska",
  // Audio
  "audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/webm",
  // Text, data and archives
  "text/plain", "text/csv", "application/json",
  "application/zip", "application/x-zip-compressed",
  // PDF and office documents
  "application/pdf", "application/rtf", "text/rtf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation"
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: 1 },
  fileFilter(req, file, callback) {
    if (!allowedMimeTypes.has(file.mimetype)) {
      const error = new Error("Unsupported file type. Upload a supported image, video, audio, document, data, or archive file.");
      error.status = 400;
      return callback(error);
    }
    callback(null, true);
  }
});

router.post("/upload", authMiddleware, (req, res, next) => {
  upload.single("file")(req, res, error => {
    if (error) {
      return res.status(error.status || (error.code === "LIMIT_FILE_SIZE" ? 413 : 400)).json({
        success: false,
        message: error.code === "LIMIT_FILE_SIZE"
          ? "File is too large. Maximum upload size is 20 MB."
          : error.message || "Invalid upload."
      });
    }
    next();
  });
}, mediaController.uploadMedia);

module.exports = router;
