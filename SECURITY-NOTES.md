# Security notes

- `backend/.env` and Git history are intentionally excluded from this archive. Create your local file from `backend/.env.example`.
- Credentials were visible in the uploaded project and screenshots. Treat the Gemini API key, AWS access key/secret, database password, and JWT secret as compromised. Revoke/rotate each credential before using the project.
- Never commit `.env`, AWS credentials, Gemini API keys, database passwords, or production JWT secrets.
- Keep the S3 bucket private and use the application's short-lived pre-signed URLs.
- Scope the IAM policy to the minimum required S3 bucket and object-prefix permissions.
- The replacement credentials must be entered only in your local `backend/.env`; do not send screenshots containing the values.
