# NgoSMIS

NgoSMIS has an **offline Android build** for one phone and an optional
**cloud-connected build** for shared Supabase records. Both include
administrator, teacher and student portals; student registration; class
management; marks; results; CSV export; password changes; and account password
resets. The downloadable GitHub Actions artifact is the offline build.

## Download/build the offline Android app

The offline variant needs no Supabase project and no internet permission. On
first launch, create an administrator username and password. The administrator
can then create teacher and student accounts; generated temporary passwords
are shown once and should be shared privately.

Build with JDK 17, Gradle 8.7 and Android SDK platform 35:

```sh
gradle assembleOfflineDebug
```

The APK is at
`app/build/outputs/apk/offline/debug/app-offline-debug.apk`. GitHub Actions
uploads it as the `NgoSMIS-offline-apk` artifact.

Offline data stays on this phone only, does not sync or back up to the cloud,
and is deleted if the app's storage is cleared or the app is uninstalled.
Passwords are hashed, but student records are not encrypted by NgoSMIS. This
mode is for demonstrations or a single-device workflow; do not use it for
school-wide real student records.

## Optional cloud-connected build

The cloud flavor shares data between authorized devices through Supabase. It
requires the project setup below and is separate from the downloadable offline
APK. The Android app contains only the Supabase public publishable/anon key;
the service-role key stays server-side.

### Supabase setup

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

After configuring `app/src/main/assets/supabase-config.js`, build the cloud
variant with `gradle assembleCloudDebug`. It requires an internet connection.
Both variants use Android's system file picker for CSV exports. Debug APKs are
for testing; securely sign a release build before distribution.

## Security and operations

The migration enables row-level security for profiles, students, classes,
marks and audit events. Students can only read their own record and marks;
teachers can read students and manage marks; administrators manage accounts
and classes. Mark changes and account operations are recorded in the audit
table. Configure Supabase backups, recovery, administrator MFA and monitoring
before using the cloud flavor with real student information.
