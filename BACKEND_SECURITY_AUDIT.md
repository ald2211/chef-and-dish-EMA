# Production Backend Security Audit – Pre-Deployment Checklist

Perform a comprehensive security audit of the existing Node.js, Express.js and MongoDB backend before deploying it to Hostinger.

**Important:** Do not unnecessarily rewrite existing code or change application functionality. First inspect the current implementation, identify security gaps, and implement necessary fixes while maintaining the existing architecture.

### 1. Environment Variables & Secrets
- Verify that all sensitive credentials are stored in environment variables.
- Ensure `.env` files are included in `.gitignore`.
- Check that no API keys, JWT secrets, database credentials or other secrets are hardcoded.
- Ensure sensitive environment variables are never exposed to the frontend.
- Validate required environment variables during application startup.
- Check whether any secrets have accidentally been committed to Git history.

### 2. Authentication & Password Security
- Verify password hashing using bcrypt or Argon2.
- Ensure passwords are never stored or logged in plain text.
- Verify JWT signature, expiration and issuer/audience where applicable.
- Ensure expired or invalid tokens are rejected.
- Review refresh-token handling, expiration and revocation if implemented.
- Prevent login brute-force attacks.
- Ensure password reset tokens are secure, time-limited and single-use.
- Verify logout and session/token invalidation behaviour.

### 3. Authorization & Access Control
- Audit all protected API endpoints.
- Ensure authentication middleware is applied wherever required.
- Verify role-based access control on the backend.
- Ensure users cannot access or modify another user's records without permission.
- Validate resource ownership for events, stock records and transactions.
- Prevent privilege escalation through user-controlled request fields.
- Ensure sensitive administrative operations are restricted to authorized roles.

### 4. API Security
- Configure Helmet with appropriate security headers.
- Configure CORS to allow only trusted frontend origins.
- Implement API rate limiting.
- Apply stricter rate limits to login, registration and password reset endpoints.
- Configure request body size limits.
- Validate HTTP methods and request parameters.
- Prevent NoSQL injection and unsafe MongoDB query construction.
- Never pass untrusted request objects directly into MongoDB queries or update operations.
- Ensure proper input validation and sanitization using the existing validation library or Zod/Joi.
- Prevent mass-assignment vulnerabilities.

### 5. MongoDB & Database Security
- Verify MongoDB Atlas credentials are stored securely.
- Use a dedicated database user with minimum required permissions.
- Ensure database access is restricted to trusted backend IP addresses where possible.
- Verify TLS is enabled for MongoDB connections.
- Review Mongoose schema validation.
- Ensure sensitive fields are excluded from API responses.
- Check for unsafe aggregation pipelines and user-controlled query operators.
- Verify stock updates use atomic operations where concurrent updates are possible.
- Ensure database backups and restoration procedures are available.

### 6. File Upload Security (If Applicable)
- Validate uploaded file types and MIME types.
- Restrict maximum file size.
- Generate safe filenames instead of trusting user-provided filenames.
- Prevent executable file uploads.
- Store uploaded files outside publicly executable directories or use secure object storage.
- Restrict access to private uploaded files.

### 7. Error Handling & Logging
- Ensure production responses never expose stack traces or internal error details.
- Avoid logging passwords, JWTs, API keys, database URLs or sensitive user information.
- Implement centralized error handling.
- Handle unhandled promise rejections and uncaught exceptions safely.
- Log important security events such as failed login attempts and unauthorized access.
- Ensure logs do not contain sensitive information.

### 8. Business Logic Security
- Verify stock quantities cannot become invalid through API manipulation.
- Prevent negative or invalid stock values unless explicitly supported.
- Ensure concurrent stock updates cannot cause incorrect inventory calculations.
- Validate event ownership and access permissions.
- Prevent duplicate transactions or repeated operations where idempotency is required.
- Verify users cannot manipulate prices, quantities or transaction totals by modifying frontend requests.
- Ensure all critical business validations happen on the backend.

### 9. Dependencies & Code Security
- Run `npm audit` and review all reported vulnerabilities.
- Check for outdated or abandoned security-critical dependencies.
- Remove unused packages and unnecessary development dependencies from production.
- Verify the Node.js version is supported.
- Check for insecure direct and transitive dependencies.
- Review exposed debug endpoints and test routes.
- Ensure development-only functionality is disabled in production.

### 10. Hostinger Deployment Security
- Ensure HTTPS is enabled with a valid SSL certificate.
- Redirect HTTP requests to HTTPS.
- Set `NODE_ENV=production`.
- Configure production environment variables securely through Hostinger.
- Verify the backend does not expose unnecessary ports or services.
- Configure appropriate reverse-proxy and trusted-proxy settings if applicable.
- Verify security headers after deployment.
- Enable available hosting backups and monitoring.
- Ensure production logs are accessible but not publicly exposed.

### 11. Final Security Testing
- Test all APIs without authentication.
- Test expired, invalid and tampered JWTs.
- Test unauthorized role access.
- Test cross-user resource access.
- Test invalid MongoDB ObjectIds and malicious query inputs.
- Test oversized request bodies.
- Test repeated login attempts and API rate limits.
- Test invalid and unexpected input types.
- Test concurrent stock updates.
- Verify production error responses do not reveal internal details.

### Expected Audit Report

After completing the audit, provide:

1. Security issues identified, categorized as Critical, High, Medium or Low.
2. Files and API endpoints affected.
3. Security fixes implemented.
4. Issues that require manual configuration in MongoDB Atlas or Hostinger.
5. Issues that remain unresolved and why.
6. A final deployment readiness assessment.

### 12. Common Web Application Attacks (OWASP Security Audit)

Audit the backend and related frontend interactions for the following vulnerabilities:

- **SQL Injection:** Although MongoDB is used, verify that no SQL injection vulnerabilities exist in any external database integrations.
- **NoSQL Injection:** Prevent malicious MongoDB operators such as `$ne`, `$gt`, `$where` and unsafe query construction.
- **Cross-Site Scripting (XSS):** Prevent stored, reflected and DOM-based XSS. Review user-generated content and frontend rendering.
- **Cross-Site Request Forgery (CSRF):** Implement CSRF protection if cookie-based authentication is used. Verify SameSite cookie settings and origin validation.
- **Server-Side Request Forgery (SSRF):** Prevent attackers from making the backend access internal services or restricted URLs through user-controlled URLs.
- **Broken Access Control (IDOR/BOLA):** Prevent users from accessing or modifying resources belonging to other users by manipulating resource IDs.
- **Denial of Service (DoS):** Implement rate limiting, request size limits, timeouts and resource consumption controls.
- **Distributed Denial of Service (DDoS):** Review available Hostinger infrastructure-level DDoS protection and appropriate traffic filtering.
- **Clickjacking:** Configure appropriate security headers, including CSP frame-ancestors or X-Frame-Options.
- **Path Traversal:** Prevent unauthorized file access through manipulated file paths and filenames.
- **HTTP Parameter Pollution:** Handle duplicate query parameters and request fields safely.
- **Mass Assignment:** Prevent users from modifying restricted database fields through unexpected request payloads.
- **Replay Attacks:** Review sensitive operations, token reuse and transaction idempotency.
- **Session Hijacking:** Secure authentication cookies, session expiration and token storage.
- **Open Redirects:** Prevent untrusted user input from redirecting users to malicious websites.
- **CORS Misconfiguration:** Verify that only trusted origins can access credential-protected APIs.

### 13. OWASP Top 10 Review

Use the latest applicable OWASP Top 10 guidance to review the application for common web security risks.

For every identified vulnerability:
1. Identify the affected endpoint or component.
2. Explain how the vulnerability could be exploited.
3. Assign a severity level.
4. Implement an appropriate fix.
5. Test that the vulnerability is no longer exploitable.

Do not perform destructive security testing against production systems. Use a staging environment for penetration testing.

**Do not claim the backend is production-ready unless the relevant security checks have actually been verified.**
