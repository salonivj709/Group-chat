const express = require("express");
const router = express.Router();
const authMiddleware = require("../middleware/authMiddleware");
const aiController = require("../controllers/aiController");

router.post("/suggestions", authMiddleware, aiController.getSuggestions);
router.post("/chat", authMiddleware, aiController.chat);

module.exports = router;
