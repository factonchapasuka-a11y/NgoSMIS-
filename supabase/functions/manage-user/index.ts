const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-ngosmis-bootstrap-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const usernamePattern = /^[a-z0-9][a-z0-9._-]{1,47}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const passwordAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";

type JsonRecord = Record<string, unknown>;

class FunctionError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function response(body: JsonRecord, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function requiredString(value: unknown, label: string, maximum = 120): string {
  if (typeof value !== "string") {
    throw new FunctionError(`${label} is required.`, 400);
  }
  const result = value.trim();
  if (!result || result.length > maximum) {
    throw new FunctionError(`${label} must be between 1 and ${maximum} characters.`, 400);
  }
  return result;
}

function temporaryPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(bytes, (byte) => passwordAlphabet[byte % passwordAlphabet.length]).join("");
}

function serviceHeaders(serviceKey: string, extra: HeadersInit = {}): Headers {
  const headers = new Headers(extra);
  headers.set("apikey", serviceKey);
  headers.set("Authorization", `Bearer ${serviceKey}`);
  return headers;
}

async function requestJson(
  url: string,
  init: RequestInit,
  errorLabel: string,
): Promise<unknown> {
  let result: Response;
  try {
    result = await fetch(url, init);
  } catch (error) {
    console.error(`${errorLabel}:`, error);
    throw new FunctionError(`${errorLabel} could not reach Supabase.`, 502);
  }
  const text = await result.text();
  if (!result.ok) {
    console.error(`${errorLabel} returned status ${result.status}.`);
    throw new FunctionError(`${errorLabel} failed. Check the Supabase function logs.`, 502);
  }
  return text ? JSON.parse(text) : null;
}

async function createAuthUser(
  baseUrl: string,
  serviceKey: string,
  username: string,
  role: "admin" | "teacher" | "student",
  fullName: string,
  password: string,
): Promise<string> {
  const result = await requestJson(
    `${baseUrl}/auth/v1/admin/users`,
    {
      method: "POST",
      headers: serviceHeaders(serviceKey, { "Content-Type": "application/json" }),
      body: JSON.stringify({
        email: `${username}@accounts.ngosmis.invalid`,
        password,
        email_confirm: true,
        user_metadata: { username, full_name: fullName },
        app_metadata: { ngosmis_role: role },
      }),
    },
    "Creating the authentication account",
  ) as { id?: string };
  if (!result.id) {
    throw new FunctionError("Supabase did not return a user ID.", 502);
  }
  return result.id;
}

async function insertRow(
  baseUrl: string,
  serviceKey: string,
  table: string,
  row: JsonRecord,
): Promise<void> {
  await requestJson(
    `${baseUrl}/rest/v1/${table}`,
    {
      method: "POST",
      headers: serviceHeaders(serviceKey, {
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      }),
      body: JSON.stringify(row),
    },
    `Creating the ${table} record`,
  );
}

async function deleteAuthUser(baseUrl: string, serviceKey: string, userId: string): Promise<void> {
  try {
    const result = await fetch(`${baseUrl}/auth/v1/admin/users/${userId}`, {
      method: "DELETE",
      headers: serviceHeaders(serviceKey),
    });
    if (!result.ok) {
      console.error(`Cleanup failed for auth user ${userId}: ${result.status}.`);
    }
  } catch (error) {
    console.error(`Cleanup could not reach Supabase for auth user ${userId}:`, error);
  }
}

async function updateAuthPassword(
  baseUrl: string,
  serviceKey: string,
  userId: string,
  password: string,
): Promise<void> {
  await requestJson(
    `${baseUrl}/auth/v1/admin/users/${userId}`,
    {
      method: "PUT",
      headers: serviceHeaders(serviceKey, { "Content-Type": "application/json" }),
      body: JSON.stringify({ password }),
    },
    "Resetting the account password",
  );
}

async function verifyAdministrator(
  request: Request,
  baseUrl: string,
  anonKey: string,
  serviceKey: string,
): Promise<string> {
  const authorization = request.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) {
    throw new FunctionError("Sign in as an administrator to perform this action.", 401);
  }
  const user = await requestJson(
    `${baseUrl}/auth/v1/user`,
    { headers: { apikey: anonKey, Authorization: authorization } },
    "Verifying the signed-in user",
  ) as { id?: string };
  if (!user.id) {
    throw new FunctionError("The access token is invalid.", 401);
  }
  const profiles = await requestJson(
    `${baseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role`,
    { headers: serviceHeaders(serviceKey) },
    "Checking the user's role",
  ) as Array<{ role: string }>;
  if (profiles[0]?.role !== "admin") {
    throw new FunctionError("Only an administrator can manage accounts.", 403);
  }
  return user.id;
}

async function writeAuditEvent(
  baseUrl: string,
  serviceKey: string,
  actorId: string | null,
  targetId: string,
  eventType: string,
): Promise<void> {
  await insertRow(baseUrl, serviceKey, "audit_events", {
    actor_id: actorId,
    target_id: targetId,
    event_type: eventType,
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return response({ error: "Method not allowed." }, 405);
  }

  const baseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/+$/, "");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!baseUrl || !anonKey || !serviceKey) {
    console.error("Supabase function secrets are not configured.");
    return response({ error: "Account management is not configured." }, 503);
  }

  let input: JsonRecord;
  try {
    input = await request.json();
  } catch {
    return response({ error: "Request body must be valid JSON." }, 400);
  }

  try {
    const action = requiredString(input.action, "Action", 40);
    if (action === "bootstrap_admin") {
      const expectedToken = Deno.env.get("NGOSMIS_BOOTSTRAP_TOKEN");
      const suppliedToken = request.headers.get("x-ngosmis-bootstrap-token");
      if (!expectedToken || expectedToken.length < 32 || suppliedToken !== expectedToken) {
        return response({ error: "Bootstrap authorization failed." }, 403);
      }
      const admins = await requestJson(
        `${baseUrl}/rest/v1/profiles?role=eq.admin&select=id&limit=1`,
        { headers: serviceHeaders(serviceKey) },
        "Checking for an existing administrator",
      ) as unknown[];
      if (admins.length) {
        return response({ error: "An administrator account already exists." }, 409);
      }
      const fullName = requiredString(input.full_name, "Administrator name");
      const password = requiredString(input.password, "Administrator password", 128);
      if (password.length < 12) {
        throw new FunctionError("Administrator password must be at least 12 characters.", 400);
      }
      const userId = await createAuthUser(baseUrl, serviceKey, "admin", "admin", fullName, password);
      try {
        await insertRow(baseUrl, serviceKey, "profiles", {
          id: userId,
          username: "admin",
          full_name: fullName,
          role: "admin",
        });
        await writeAuditEvent(baseUrl, serviceKey, userId, userId, "admin.bootstrapped");
      } catch (error) {
        await deleteAuthUser(baseUrl, serviceKey, userId);
        throw error;
      }
      return response({ username: "admin" }, 201);
    }

    const actorId = await verifyAdministrator(request, baseUrl, anonKey, serviceKey);
    if (action === "create_teacher" || action === "create_student") {
      const role = action === "create_teacher" ? "teacher" : "student";
      const usernameInput = requiredString(
        action === "create_student" ? input.admission_no : input.username,
        action === "create_student" ? "Admission number" : "Username",
        48,
      );
      const username = usernameInput.toLowerCase();
      if (!usernamePattern.test(username)) {
        throw new FunctionError("Use 2–48 letters, numbers, dots, underscores or hyphens for the login.", 400);
      }
      const fullName = requiredString(input.full_name, "Full name");
      const password = temporaryPassword();
      const userId = await createAuthUser(baseUrl, serviceKey, username, role, fullName, password);
      try {
        await insertRow(baseUrl, serviceKey, "profiles", {
          id: userId,
          username,
          full_name: fullName,
          role,
        });
        if (role === "student") {
          const age = Number(input.age);
          if (!Number.isInteger(age) || age < 1 || age > 100) {
            throw new FunctionError("Student age must be a whole number between 1 and 100.", 400);
          }
          const gender = requiredString(input.gender, "Gender", 12);
          if (!["Female", "Male", "Other"].includes(gender)) {
            throw new FunctionError("Select a valid gender.", 400);
          }
          const classId = requiredString(input.class_id, "Class");
          if (!uuidPattern.test(classId)) {
            throw new FunctionError("Select a valid class.", 400);
          }
          const dateOfBirth = input.date_of_birth == null || input.date_of_birth === ""
            ? null
            : requiredString(input.date_of_birth, "Date of birth", 10);
          await insertRow(baseUrl, serviceKey, "students", {
            id: userId,
            admission_no: usernameInput,
            full_name: fullName,
            gender,
            age,
            date_of_birth: dateOfBirth,
            class_id: classId,
          });
        }
        await writeAuditEvent(baseUrl, serviceKey, actorId, userId, `account.${role}.created`);
      } catch (error) {
        await deleteAuthUser(baseUrl, serviceKey, userId);
        throw error;
      }
      return response({ username: usernameInput, temporary_password: password }, 201);
    }

    if (action === "delete_student") {
      const userId = requiredString(input.user_id, "Student account ID", 36);
      if (!uuidPattern.test(userId)) {
        return response({ error: "Student account ID is invalid." }, 400);
      }
      const studentRows = await requestJson(
        `${baseUrl}/rest/v1/students?id=eq.${encodeURIComponent(userId)}&select=id`,
        { headers: serviceHeaders(serviceKey) },
        "Checking the student account",
      ) as unknown[];
      if (!studentRows.length) {
        throw new FunctionError("Student account was not found.", 404);
      }
      await writeAuditEvent(baseUrl, serviceKey, actorId, userId, "account.student.deletion_requested");
      const deletion = await fetch(`${baseUrl}/auth/v1/admin/users/${userId}`, {
        method: "DELETE",
        headers: serviceHeaders(serviceKey),
      });
      if (!deletion.ok) {
        console.error(`Deleting student failed: ${deletion.status}.`);
        throw new FunctionError("Could not delete the student account.", 502);
      }
      return response({ deleted: true });
    }

    if (action === "reset_account_password") {
      const userId = requiredString(input.user_id, "Account ID", 36);
      if (!uuidPattern.test(userId)) {
        throw new FunctionError("Account ID is invalid.", 400);
      }
      const profiles = await requestJson(
        `${baseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=id,username,role`,
        { headers: serviceHeaders(serviceKey) },
        "Checking the account",
      ) as Array<{ id: string; username: string; role: string }>;
      const profile = profiles[0];
      if (!profile || !["teacher", "student"].includes(profile.role)) {
        throw new FunctionError("Teacher or student account was not found.", 404);
      }
      const password = temporaryPassword();
      await writeAuditEvent(baseUrl, serviceKey, actorId, userId, "account.password.reset_requested");
      await updateAuthPassword(baseUrl, serviceKey, userId, password);
      return response({ username: profile.username, temporary_password: password });
    }

    return response({ error: "Unsupported account-management action." }, 400);
  } catch (error) {
    if (error instanceof FunctionError) {
      return response({ error: error.message }, error.status);
    }
    console.error("Account-management request failed:", error);
    return response({ error: "Account management failed. Check the Supabase function logs." }, 500);
  }
});
