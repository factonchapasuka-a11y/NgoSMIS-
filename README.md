# NgoSMIS

NgoSMIS is an Android student information app with shared Supabase accounts and
records. The app supports administrator, teacher and student portals; student
registration; class management; marks; results; CSV export; password changes;
and administrator password resets. Student data and passwords are not stored
in the app's local database. Passwords are handled by Supabase Auth, and table
access is restricted with PostgreSQL row-level security.

## Required Supabase setup

The Android client is deliberately disabled until a Supabase project is
configured. The repository does not contain project credentials, and its
publishable/anon key alone is not sufficient: the server-side account
management function also needs a private service-role key.

1. Create a Supabase project and install the Supabase CLI. Link the project,
   then apply the schema:

   ```sh
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   supabase db push
   ```

2. Supabase provides `SUPABASE_URL`, `SUPABASE_ANON_KEY` and
   `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. Generate a one-time
   bootstrap token with `openssl rand -hex 32` and store only that token as a
   function secret:

   ```sh
   supabase secrets set NGOSMIS_BOOTSTRAP_TOKEN="YOUR_ONE_TIME_RANDOM_TOKEN"
   ```

   **Never put the service-role key in the Android app, GitHub, or this
   repository.** Supabase supplies it only to the server-side function, where
   it is used for account administration.

3. Deploy the administrator-only account management function:

   ```sh
   supabase functions deploy manage-user --no-verify-jwt
   ```

   JWT verification is performed by the function itself for administrator
   actions. The one-time bootstrap action is separately protected by the
   random bootstrap token and refuses to run once an administrator exists.

4. Create the first administrator from a trusted terminal. Use a unique
   password of at least 12 characters and keep the bootstrap token private:

   ```sh
   curl --fail-with-body --request POST \
     "https://YOUR_PROJECT_REF.supabase.co/functions/v1/manage-user" \
     --header "apikey: YOUR_PUBLISHABLE_OR_ANON_KEY" \
     --header "x-ngosmis-bootstrap-token: YOUR_ONE_TIME_RANDOM_TOKEN" \
     --header "Content-Type: application/json" \
     --data '{"action":"bootstrap_admin","full_name":"School Administrator","password":"USE-A-UNIQUE-12-CHARACTER-OR-LONGER-PASSWORD"}'
   ```

   Remove `NGOSMIS_BOOTSTRAP_TOKEN` from Supabase function secrets after the
   first administrator is created:

   ```sh
   supabase secrets unset NGOSMIS_BOOTSTRAP_TOKEN
   ```

   Disable public email sign-ups in Supabase Auth; NgoSMIS provisions accounts
   through the protected function.

5. Add only the project URL and publishable/anon key to
   `app/src/main/assets/supabase-config.js`:

   ```js
   window.NgoSMISConfig = Object.freeze({
     url: "https://YOUR_PROJECT_REF.supabase.co",
     anonKey: "YOUR_PUBLISHABLE_OR_ANON_KEY",
   });
   ```

   The publishable/anon key is intended for clients; database policies and
   server-side role checks provide the security. Do not copy the service-role
   key here. Rebuild the APK after configuring this file.

## Build and install

With JDK 17, Gradle 8.7 and Android SDK platform 35 installed:

```sh
gradle assembleDebug
```

The APK is at `app/build/outputs/apk/debug/app-debug.apk`. GitHub Actions
builds the APK for validation and uploads a `NgoSMIS-debug-apk` artifact only
when the client Supabase configuration is present. The debug build is for
testing. Create and securely sign a release build before public distribution.

The app requires an internet connection to sync shared records. It uses
Android's system file picker for CSV exports. Temporary passwords generated
for new accounts and password resets are displayed once to the administrator;
share them privately and have each user change their password after signing
in.

## Security and operations

The migration enables row-level security for profiles, students, classes,
marks and audit events. Students can only read their own record and marks;
teachers can read students and manage marks; administrators manage accounts
and classes. Mark changes and account operations are recorded in the audit
table. Configure Supabase backups, recovery, administrator MFA and monitoring
for the needs of the school before using real student information.
