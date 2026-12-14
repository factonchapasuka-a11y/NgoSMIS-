# NgoSMIS

NgoSMIS is an Android app for student registration, teacher accounts, class
management, mark entry and student results. The Android app bundles its web UI,
so it works without a network connection. On Android, CSV exports use the
system file picker so results can be saved to the phone.

## Build the APK

Open this repository in Android Studio and build the `app` configuration, or
run:

```sh
gradle assembleDebug
```

The debug APK is written to
`app/build/outputs/apk/debug/app-debug.apk`. GitHub Actions builds this APK
for pushes, pull requests and manual workflow runs; download it from the
workflow run's `NgoSMIS-debug-apk` artifact.

The debug APK is for testing, not public distribution. A release APK needs to
be signed with a secure release key.

## Demo accounts and data

- Administrator: `admin` / `admin123`
- Create teacher accounts from the administrator portal.
- Register a student to create its login; the initial password is the
  admission number followed by `123`.
- The grade scale is A (80–100), B (70–79), C (60–69), D (50–59), F (below
  50). Averages use equal weighting across marks entered so far.

All records and passwords are stored in the app's local WebView storage on one
device. They do not synchronize or receive server-side protection. This
prototype is not suitable for real student data or school-wide use until a
secure backend, proper authentication, access controls, backups and audit logs
are added.
