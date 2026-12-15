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
│   │   ├── messageController.js
│   │   └── userController.js
│   ├── handlers/personalChat.js
│   ├── middleware/authMiddleware.js
│   ├── routes/
│   │   ├── authRoutes.js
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

The Group Lounge and Personal Messages pages support image, video, PDF, text, Word, and Excel attachments (maximum 20 MB per file). Both group and personal attachments are persisted in MySQL while the actual file bytes remain in the private S3 bucket.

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
      "Action": ["s3:PutObject", "s3:GetObject"],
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
5. Select a supported file. The backend validates the file, uploads it to S3, confirms the uploaded object exists, and returns a short-lived pre-signed URL. Socket.IO sends group media only to `group_lounge` and personal media only to the matching private room. Group attachments are saved in `group_media_messages`; personal attachments are saved in `personal_media_messages`. Both histories generate fresh pre-signed URLs when loaded. Group Lounge attachments are saved in `group_media_messages` and are included when the group history is reloaded.

### Media security and limitations

- Upload requests require a valid JWT.
- Maximum upload size is 20 MB; unsupported MIME types are rejected.
- Files are stored under `uploads/<authenticated-user-id>/` and the server checks ownership before creating a share event.
- S3 objects remain private. Download/view URLs expire after `MEDIA_URL_TTL_SECONDS` (default: 3600 seconds / one hour). When a conversation is reopened, the backend creates fresh pre-signed URLs for its saved personal attachments.
- The application uses the AWS SDK default credential provider chain. Prefer IAM roles on AWS compute services instead of long-lived access keys.
