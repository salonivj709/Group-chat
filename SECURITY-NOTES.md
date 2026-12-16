# Security notes

- `backend/.env` is intentionally not included in this archive. Create it locally from `backend/.env.example`.
- The AWS access key and secret included in the uploaded source archive were exposed in this conversation. Deactivate that key in IAM and create a replacement before using the application.
- Never commit `.env`, AWS credentials, database passwords, or production JWT secrets.
- Keep the S3 bucket private and use the application's short-lived pre-signed URLs.
- The IAM policy should be scoped to `arn:aws:s3:::YOUR_BUCKET_NAME/uploads/*` only.
