# Gather — Group Chat and Socket.IO Personal Messages

A full-stack chat application using Node.js, Express, Socket.IO, MySQL, JWT, and a vanilla HTML/CSS/JavaScript frontend.

## Features

- User signup and login (email or phone)
- Password hashing with bcrypt
- JWT authentication for REST API and Socket.IO connections
- Group Lounge messages saved in MySQL and broadcast to connected clients
- Personal Messages: find a registered user by email
- Deterministic one-to-one Socket.IO rooms (`private_<smallerUserId>_<largerUserId>`)
- Personal messages stored in MySQL and delivered only to sockets in that room
- Text and media conversation history loaded when a user joins a personal chat
- Personal media records saved with sender and recipient IDs; recipients can see attachments after reconnecting
- Switching chats leaves the previous personal room; disconnecting automatically leaves all rooms

## Project structure

```text
Gather-SocketIO-Personal-Messages/
├── database.sql
├── README.md
├── backend/
│   ├── config/db.js
│   ├── controllers/
│   │   ├── authController.js
│   │   ├── mediaController.js
│   │   ├── messageController.js
│   │   └── userController.js
│   ├── handlers/personalChat.js
│   ├── middleware/authMiddleware.js
│   ├── services/
│   │   ├── messageArchiveService.js
│   │   └── runMessageArchive.js
│   ├── routes/
│   │   ├── authRoutes.js
│   │   ├── mediaRoutes.js
│   │   ├── messageRoutes.js
│   │   └── userRoutes.js
│   ├── .env.example
│   ├── package.json
│   └── server.js
└── frontend/
    ├── config.js
    ├── login.html
    ├── signup.html
    ├── index.html
    ├── personal-chat.html
    ├── css/style.css
    └── js/
```

## 1. Database setup

1. Open MySQL Workbench or phpMyAdmin.
2. Run `database.sql` using your MySQL account.
3. The script creates the `chatgroup` database and the `users`, `messages`, `personal_messages`, `personal_media_messages`, and `group_media_messages` tables. The backend also creates both media tables automatically at startup.

If you already have the `chatgroup` database and users, do not drop the database. You can run only the `CREATE TABLE IF NOT EXISTS personal_media_messages (...)` section from `database.sql` if needed; the backend also creates it automatically. Existing users and messages are preserved.

The `users` table must contain `id`, `name`, `email`, `phone`, and `password_hash`. Email must be unique.

## 2. Backend setup

Open a terminal in the `backend` folder:

```bash
npm install
```

Create your local environment file:

**Windows PowerShell**

```powershell
Copy-Item .env.example .env
```

Edit `backend/.env` with your own MySQL credentials and a long random JWT secret:

```env
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=your_mysql_password
DB_NAME=chatgroup
PORT=5000
JWT_SECRET=replace_with_a_long_random_secret
FRONTEND_ORIGIN=http://127.0.0.1:5500,http://localhost:5500
```

Start the backend:

```bash
npm run dev
```

Check this URL in your browser:

`http://127.0.0.1:5000/api/health`

Expected response indicates the API and MySQL are connected.

## 3. Frontend setup

1. Open the project folder in VS Code.
2. Open the `frontend` folder.
3. Right-click `login.html` and select **Open with Live Server**.
4. Use `http://127.0.0.1:5500/login.html`.
5. `frontend/config.js` points the API and Socket.IO client to `http://127.0.0.1:5000` by default.

If Live Server uses a different port, add that exact frontend origin to `FRONTEND_ORIGIN` in `backend/.env`, then restart the backend. The Socket.IO browser client is loaded from the Socket.IO CDN, so the browser needs internet access.

## 4. Test the application

1. Open `signup.html` and register two different users with different email addresses.
2. Log in as the first user.
3. Open **Personal Messages** from the Group Lounge.
4. Enter the second user's registered email address and click **Join personal chat**.
5. The app searches for the user, then emits `join_room` with the recipient's user ID.
6. Log in as the second user in another browser/incognito window and search for the first user's email. Both users must join the same conversation to receive live messages.
7. Send a message from either side. It is saved in `personal_messages` and emitted only to the shared private room.
8. Switch to another user to leave the previous room. Refresh/reconnect to restore the selected conversation and load its saved history.

## 5. Important implementation details

### Email search

`GET /api/users/search?email=user@example.com` requires a Bearer JWT. It returns only the matching user's public fields (`id`, `name`, `email`) and excludes the signed-in user.

### Socket.IO authentication

The browser connects using:

```js
io(SOCKET_URL, { auth: { token } });
```

The backend verifies the JWT in Socket.IO middleware and stores the identity in `socket.data.user`.

### Personal chat events

- `join_room` — joins a deterministic room for the current user and selected recipient; returns conversation history in the acknowledgement.
- `leave_room` — explicitly leaves the active personal room.
- `new_message` — validates and saves the message, then emits it only with `io.to(roomId).emit("new_message", savedMessage)`.

Both users should open the same conversation to receive live messages. Media is saved to MySQL and appears in conversation history even if the recipient was offline when it was sent. Socket.IO automatically removes a disconnected socket from its rooms.

### Main API endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Check API and database |
| POST | `/api/auth/signup` | Register a user |
| POST | `/api/auth/login` | Login and receive JWT |
| GET | `/api/messages` | Load Group Lounge history (JWT required) |
| POST | `/api/messages` | Create a group message (JWT required) |
| GET | `/api/users/search?email=...` | Find another user by email (JWT required) |

## Security notes

- Never commit `backend/.env` or real database credentials to GitHub.
- `.env.example` contains placeholders only.
- If a real `.env` or password was ever pushed to a public repository, rotate the MySQL password and JWT secret.
- The app uses local development URLs by default; configure HTTPS, production origins, and secret management before deployment.

## 6. AWS S3 media sharing setup

The Group Lounge and Personal Messages pages support images, videos, audio, PDF, text/CSV/JSON, ZIP archives, and Word, Excel, PowerPoint, and RTF documents (maximum 20 MB per file). Both group and personal attachments are persisted in MySQL while the actual file bytes remain in the private S3 bucket.

### Create and secure the S3 bucket

1. In AWS Console, open **S3 → Create bucket** and choose a globally unique bucket name and your preferred region.
2. Keep **Block all public access** enabled. The application uses short-lived pre-signed download URLs; objects are not public.
3. Open **Permissions → CORS** and paste the contents of `backend/s3-cors.json`. Change the origins if Live Server uses another address. This CORS rule allows the browser to display/download objects. Uploads themselves are sent to the Node.js backend, so the browser does not upload directly to S3.
4. Do not add a public-read bucket policy and do not enable ACLs.

### Create IAM permissions

Create an IAM user for local development (or use an EC2 IAM role in production). Give it only the following permissions, replacing the bucket name with yours:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::YOUR_BUCKET_NAME/uploads/*"
    }
  ]
}
```

For local development, create an access key and store it only in `backend/.env`. Never paste keys into JavaScript or commit them to GitHub. On EC2, attach an IAM role with this policy and leave the access-key variables unset.

### Configure and run

1. Copy `backend/.env.example` to `backend/.env` and fill in your MySQL and AWS settings (`AWS_REGION`, `AWS_S3_BUCKET`, and local AWS credentials if not using an IAM role).
2. In a terminal, run:

```bash
cd backend
npm install
npm run dev
```

3. Open the frontend using Live Server and log in.
4. In Group Lounge, choose **Attach media**. In Personal Messages, first join a user and then choose **Attach**.
5. Select a supported file. The backend validates the file type and size, uploads it to S3, verifies the object's owner and metadata with HeadObject, and returns a short-lived pre-signed URL. Socket.IO sends group media only to `group_lounge` and personal media only to the matching private room. Group attachments are saved in `group_media_messages`; personal attachments are saved in `personal_media_messages`. Both histories generate fresh pre-signed URLs when loaded. Group Lounge attachments are saved in `group_media_messages` and are included when the group history is reloaded.

### Media security and limitations

- Upload requests require a valid JWT.
- Maximum upload size is 20 MB; unsupported MIME types are rejected.
- Files are stored under `uploads/<authenticated-user-id>/` and the server checks ownership before creating a share event.
- S3 objects remain private. Download/view URLs expire after `MEDIA_URL_TTL_SECONDS` (default: 3600 seconds / one hour). When a conversation is reopened, the backend creates fresh pre-signed URLs for its saved personal attachments.
- The application uses the AWS SDK default credential provider chain. Prefer IAM roles on AWS compute services instead of long-lived access keys.


## 7. Deployment overview (AWS EC2 + Nginx)

A production deployment can serve the static frontend through Nginx and reverse-proxy `/api` and `/socket.io/` to the Node.js backend.

1. Launch an Ubuntu EC2 instance and attach an IAM role with the S3 policy above. Do not create long-lived AWS access keys for the EC2 server.
2. Configure a MySQL database (preferably Amazon RDS). Allow the EC2 security group to connect to the database on port 3306.
3. Allow inbound ports 80 and 443 to the EC2 instance. Keep port 5000 private; do not expose it publicly.
4. Install Node.js LTS, Nginx, and PM2 on EC2. Clone the repository and run `npm ci` inside `backend`.
5. Create `backend/.env` on the server with production MySQL credentials, a new strong `JWT_SECRET`, `PORT=5000`, `FRONTEND_ORIGIN=https://YOUR_DOMAIN`, `AWS_REGION`, `AWS_S3_BUCKET`, and `MEDIA_URL_TTL_SECONDS=3600`. With an EC2 IAM role, leave `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` unset.
6. Configure Nginx to serve the `frontend` directory and proxy `/api/` and `/socket.io/` to `http://127.0.0.1:5000`. Enable WebSocket upgrade headers for `/socket.io/`.
7. Start the backend with `pm2 start server.js --name gather-api` from the backend directory and run `pm2 save`.
8. Add HTTPS with a valid TLS certificate. Update the S3 CORS `AllowedOrigins` to your exact HTTPS frontend domain if browser access to S3 objects is needed.
9. Open `https://YOUR_DOMAIN/login.html`, test login from two accounts, and test group and personal image/video/document sharing.

The frontend configuration automatically uses the same origin in production. For local Live Server it continues to use `http://127.0.0.1:5000`.

### Example Nginx site configuration

```nginx
server {
    listen 80;
    server_name YOUR_DOMAIN;

    root /var/www/Gather-SocketIO-Group-chat/frontend;
    index login.html;

    location / {
        try_files $uri $uri/ =404;
    }

    location /api/ {
        proxy_pass http://127.0.0.1:5000/api/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }

    location /socket.io/ {
        proxy_pass http://127.0.0.1:5000/socket.io/;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 86400;
    }
}
```

Before going live, replace `YOUR_DOMAIN`, configure HTTPS, and verify your database backups and S3 lifecycle/retention policy.


## 8. Keep the active chat table small (scheduled message archiving)

As the number of users and messages grows, the active `messages` table can become
large and slower to query. Gather now archives old **Group Lounge text messages**
into a separate MySQL table named `ArchivedChat`.

### What the scheduled job does

- Uses the `cron` npm package to run every day at **2:00 AM**.
- By default, selects group messages older than **1 day (24 hours)**.
- Copies each batch into `ArchivedChat`, preserving the original message ID,
  sender/user ID, message text, and original creation timestamp.
- Deletes rows from `messages` only after the archive insert succeeds, in the
  same MySQL transaction.
- Processes up to 500 rows per transaction by default to reduce long-running
  locks. The batch size can be changed with `ARCHIVE_BATCH_SIZE`.
- Prevents overlapping archive runs in the same Node.js process.
- Logs the number of rows moved and logs failures without intentionally
  deleting unarchived messages.

Personal one-to-one messages and S3 media metadata are not moved by this job.
They are separate conversation/history tables and are outside this assignment's
"Chat table" requirement.

### Database setup

Run the updated `database.sql`. The backend also creates `ArchivedChat`
automatically at startup, so the table is ensured even if you already have a
database. Do not drop your existing database.

### Environment settings

Set these in `backend/.env` (the defaults are shown):

```env
ARCHIVE_RETENTION_DAYS=1
ARCHIVE_CRON_SCHEDULE=0 2 * * *
ARCHIVE_TIMEZONE=Asia/Kolkata
ARCHIVE_BATCH_SIZE=500
```

The cron expression `0 2 * * *` means every day at 2:00 AM. Use a valid IANA
timezone such as `Asia/Kolkata` if your server runs in a different timezone.

### Test it manually

To test without waiting until 2:00 AM:

```bash
cd backend
npm install
npm run archive:messages
```

The manual command runs the same archive logic once and exits. For a safe test,
first insert a test message with a `created_at` value older than 24 hours, run
the command, then verify:

```sql
SELECT * FROM ArchivedChat ORDER BY archived_at DESC LIMIT 20;
SELECT * FROM messages ORDER BY created_at ASC LIMIT 20;
```

After the job runs, the old test row should be in `ArchivedChat` and no longer
in `messages`. Recent messages should remain in `messages`.

### Important

- Keep `backend/.env` private; commit only `backend/.env.example`.
- For production, run only one scheduled archive worker (or add a distributed
  lock if you deploy multiple backend instances), otherwise each instance will
  schedule the same job. The row-level transactions and archive primary key
  make repeated processing safer, but a single scheduler is the recommended setup.
- This is database archiving, not permanent deletion: archived rows remain in
  `ArchivedChat` for later reporting or retrieval.


## 9. Gemini AI-powered chat suggestions

Gather includes optional AI writing assistance in both the Group Lounge and Personal Messages.

### Features

- **Predictive typing:** after the user types at least three characters, Gemini suggests three short continuations. Select a suggestion to append it to the draft.
- **Smart replies:** when another user sends a text message, Gemini suggests up to three short replies. Select one to place it in the composer; it is not sent automatically.
- **Personalization:** choose Casual, Friendly, Formal, or With emojis from the style selector.
- **Secure backend integration:** the browser calls the authenticated `/api/ai/suggestions` endpoint. The Gemini API key is read only by Node.js and is never sent to the browser.
- **Rate limiting:** each signed-in user is limited to 30 AI suggestion requests per minute in each backend process.

### Configure Gemini

1. Create an API key in [Google AI Studio](https://aistudio.google.com/app/apikey).
2. Copy `backend/.env.example` to `backend/.env` if you have not already created the environment file.
3. Add your key:

```env
GEMINI_API_KEY=your_real_key_here
GEMINI_MODEL=gemini-3.8-flash
GEMINI_FALLBACK_MODELS=gemini-3.5-flash-lite
GEMINI_REQUEST_TIMEOUT_MS=25000
```

4. Restart the backend with `npm run dev`.
5. Open the Group Lounge or Personal Messages page, type a message, and choose a suggestion. Test smart replies by sending a message from the second account.

The primary model defaults to `gemini-3.8-flash`; `gemini-3.5-flash-lite` is used as a fallback. The backend retries temporary capacity, rate-limit, and server errors before trying the fallback model. You can change the comma-separated `GEMINI_FALLBACK_MODELS` list to models enabled for your Google AI Studio key. Restart the backend after changing `.env`.

### Privacy and cost

Only the current draft or incoming message and a small amount of optional context are sent to Gemini for generating suggestions. Do not send passwords, access tokens, or other secrets in chat messages. AI suggestions require an active Gemini API key and are subject to Google's model availability, API quota, and billing terms. If Gemini is not configured or temporarily unavailable, normal chat and media sharing continue to work.

The implementation uses Gemini's `generateContent` REST API from the backend, with bounded retries, fallback models, request timeouts, and clearer error messages. See the [Gemini API documentation](https://ai.google.dev/gemini-api/docs) for current model availability and API usage.


## 9. Dedicated Gather AI assistant

The **Gather AI** item in the sidebar opens a standalone assistant conversation (separate from Group Lounge and Personal Messages). It supports multi-turn Gemini chat, typing indicator, suggested starter prompts, New chat, and Clear history. Conversation history is stored in the current browser per signed-in user; message requests are authenticated and the Gemini API key remains on the backend.

The endpoint is `POST /api/ai/chat` with a Bearer JWT. Configure `GEMINI_API_KEY` and `GEMINI_MODEL` in `backend/.env`, restart the backend, then open `frontend/ai-chat.html` through Live Server. The existing inline typing suggestions and smart replies remain available in the regular chats.
