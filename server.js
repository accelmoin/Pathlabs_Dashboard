import crypto from "node:crypto";
import http from "node:http";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cwd = process.cwd();
const publicDir = path.join(cwd, "public");
const configPath = path.join(cwd, "dashboard.config.json");

const defaultConfig = {
  spreadsheetUrl: "",
  spreadsheetId: "",
  includeFutureMonths: false,
  thresholds: {
    under: 70,
    over: 100
  }
};

const staticMimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

const CACHE_TTL = {
  workbook: 60_000,
  query: 20_000,
  config: 60_000
};

const memoryCache = new Map();

const STANDARD_COLUMNS = {
  month: ["month", "months"],
  date: ["date", "dates"],
  resource: ["resourcename", "teammembersname", "person", "name"],
  account: ["account"],
  milestone: ["milestone"],
  comment: ["ticketnamecomment", "ticketcomment", "comment", "task", "note"],
  platform: ["platform"],
  timeMin: ["timeinmin", "timeinminutes", "minutes"],
  timeHours: ["timeinhours", "hours"]
};

const DNU_COLUMNS = {
  month: ["months", "month"],
  date: ["date", "dates"],
  resource: ["teammembersname", "resourcename", "person", "name"],
  account: ["account"],
  milestone: ["milestone"],
  platform: ["platform"],
  leaveType: ["leavetype", "leavestype"]
};

const LEAVES_TRACKER_COLUMNS = {
  month: ["months", "month"],
  date: ["date", "dates"],
  resource: ["resourcename", "teammembersname", "person", "name"],
  leaveType: ["leavetype", "leavestype"]
};

const SKIP_SHEETS = ["Summary", "Dashboard", "README", "Instructions", "Template"];

const RESOURCE_CONFIG = {
  BILLABLE_DISPLAY: [
    "Abhirup Ukey",
    "Aritra Ganguly",
    "Hardik Sharma",
    "Sohan Wagh",
    "Swapnil Kosare",
    "Vaishnavi kulkarni"
  ],
  NON_BILLABLE_DISPLAY: [
    "Zoheen Bagwan",
    "Akab Karnalkar",
    "Ashish bhalshankar",
    "Tanvi bagal"
  ],
  BILLABLE_LOWER: [
    "abhirup ukey",
    "aritra ganguly",
    "hardik sharma",
    "sohan wagh",
    "swapnil kosare",
    "vaishnavi kulkarni"
  ],
  NON_BILLABLE_LOWER: [
    "zoheen bagwan",
    "akab karnalkar",
    "ashish bhalshankar",
    "tanvi bagal"
  ],
  safeString(value) {
    if (value === null || value === undefined) {
      return "";
    }

    return `${value}`.trim();
  },
  isBillable(resourceName) {
    return this.BILLABLE_LOWER.includes(this.safeString(resourceName).toLowerCase());
  },
  isNonBillable(resourceName) {
    return this.NON_BILLABLE_LOWER.includes(this.safeString(resourceName).toLowerCase());
  },
  getAllBillable() {
    return [...this.BILLABLE_DISPLAY];
  },
  getAllNonBillable() {
    return [...this.NON_BILLABLE_DISPLAY];
  }
};

function getCached(key) {
  const entry = memoryCache.get(key);
  if (!entry || entry.expiresAt < Date.now()) {
    memoryCache.delete(key);
    return null;
  }

  return entry.value;
}

function setCached(key, value, ttlMs) {
  memoryCache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs
  });
}

async function loadConfig() {
  const envConfig = {
    spreadsheetUrl: `${process.env.SPREADSHEET_URL || ""}`.trim(),
    spreadsheetId: `${process.env.SPREADSHEET_ID || ""}`.trim(),
    includeFutureMonths: ["1", "true", "yes", "on"].includes(`${process.env.INCLUDE_FUTURE_MONTHS || ""}`.trim().toLowerCase()),
    thresholdUnder: process.env.UTILIZATION_THRESHOLD_UNDER,
    thresholdOver: process.env.UTILIZATION_THRESHOLD_OVER
  };

  try {
    const raw = await readFile(configPath, "utf8");
    const parsed = JSON.parse(raw);
    return {
      ...defaultConfig,
      ...parsed,
      ...(envConfig.spreadsheetUrl ? { spreadsheetUrl: envConfig.spreadsheetUrl } : {}),
      ...(envConfig.spreadsheetId ? { spreadsheetId: envConfig.spreadsheetId } : {}),
      ...(process.env.INCLUDE_FUTURE_MONTHS ? { includeFutureMonths: envConfig.includeFutureMonths } : {}),
      thresholds: {
        ...defaultConfig.thresholds,
        ...(parsed.thresholds || {}),
        ...(envConfig.thresholdUnder ? { under: toFiniteNumber(envConfig.thresholdUnder, defaultConfig.thresholds.under) } : {}),
        ...(envConfig.thresholdOver ? { over: toFiniteNumber(envConfig.thresholdOver, defaultConfig.thresholds.over) } : {})
      }
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return {
        ...structuredClone(defaultConfig),
        ...(envConfig.spreadsheetUrl ? { spreadsheetUrl: envConfig.spreadsheetUrl } : {}),
        ...(envConfig.spreadsheetId ? { spreadsheetId: envConfig.spreadsheetId } : {}),
        ...(process.env.INCLUDE_FUTURE_MONTHS ? { includeFutureMonths: envConfig.includeFutureMonths } : {}),
        thresholds: {
          ...defaultConfig.thresholds,
          ...(envConfig.thresholdUnder ? { under: toFiniteNumber(envConfig.thresholdUnder, defaultConfig.thresholds.under) } : {}),
          ...(envConfig.thresholdOver ? { over: toFiniteNumber(envConfig.thresholdOver, defaultConfig.thresholds.over) } : {})
        }
      };
    }

    throw new Error(`Unable to read dashboard config: ${error.message}`);
  }
}

function sanitizeConfig(input = {}) {
  return {
    spreadsheetUrl: `${input.spreadsheetUrl || ""}`.trim(),
    spreadsheetId: `${input.spreadsheetId || ""}`.trim(),
    includeFutureMonths: Boolean(input.includeFutureMonths),
    thresholds: {
      under: toFiniteNumber(input?.thresholds?.under, defaultConfig.thresholds.under),
      over: toFiniteNumber(input?.thresholds?.over, defaultConfig.thresholds.over)
    }
  };
}

async function saveConfig(input) {
  const nextConfig = sanitizeConfig(input);
  await writeFile(configPath, `${JSON.stringify(nextConfig, null, 2)}\n`, "utf8");
  memoryCache.delete("dashboard-config");
  memoryCache.delete("workbook-context");
  return nextConfig;
}

async function findServiceAccount() {
  const cached = getCached("service-account");
  if (cached) {
    return cached;
  }

  const envServiceAccount = `${process.env.GOOGLE_SERVICE_ACCOUNT_JSON || ""}`.trim();
  if (envServiceAccount) {
    try {
      const parsed = JSON.parse(envServiceAccount);
      if (parsed.type === "service_account" && parsed.client_email && parsed.private_key) {
        setCached("service-account", parsed, CACHE_TTL.config);
        return parsed;
      }
    } catch (error) {
      throw new Error(`GOOGLE_SERVICE_ACCOUNT_JSON is invalid: ${error.message}`);
    }
  }

  const envServiceAccountFile = `${process.env.GOOGLE_SERVICE_ACCOUNT_FILE || ""}`.trim();
  if (envServiceAccountFile) {
    try {
      const raw = await readFile(envServiceAccountFile, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed.type === "service_account" && parsed.client_email && parsed.private_key) {
        setCached("service-account", parsed, CACHE_TTL.config);
        return parsed;
      }
    } catch (error) {
      throw new Error(`GOOGLE_SERVICE_ACCOUNT_FILE could not be read: ${error.message}`);
    }
  }

  const entries = await readdir(cwd, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json") || entry.name === path.basename(configPath)) {
      continue;
    }

    try {
      const raw = await readFile(path.join(cwd, entry.name), "utf8");
      const parsed = JSON.parse(raw);

      if (parsed.type === "service_account" && parsed.client_email && parsed.private_key) {
        setCached("service-account", parsed, CACHE_TTL.config);
        return parsed;
      }
    } catch {
      // Ignore unrelated JSON files.
    }
  }

  throw new Error("No Google service account JSON was found in the current folder.");
}

function parseSpreadsheetId(value) {
  const source = `${value || ""}`.trim();
  if (!source) {
    return "";
  }

  const match = source.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match) {
    return match[1];
  }

  if (/^[a-zA-Z0-9-_]+$/.test(source)) {
    return source;
  }

  return "";
}

function toFiniteNumber(value, fallback = null) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function base64url(input) {
  return Buffer.from(input).toString("base64url");
}

function createJwt(serviceAccount) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const payload = {
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
    aud: "https://oauth2.googleapis.com/token",
    iat: issuedAt,
    exp: issuedAt + 3600
  };
  const encodedHeader = base64url(JSON.stringify(header));
  const encodedPayload = base64url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = crypto.sign("RSA-SHA256", Buffer.from(signingInput), serviceAccount.private_key);

  return `${signingInput}.${signature.toString("base64url")}`;
}

async function getAccessToken(serviceAccount) {
  const form = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion: createJwt(serviceAccount)
  });
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded"
    },
    body: form
  });

  if (!response.ok) {
    throw new Error(`Google token request failed with ${response.status}: ${await response.text()}`);
  }

  const payload = await response.json();
  if (!payload.access_token) {
    throw new Error("Google token response did not include an access token.");
  }

  return payload.access_token;
}

async function googleJson(url, accessToken) {
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  });

  if (!response.ok) {
    const errorText = await response.text();

    if (response.status === 403 && errorText.includes("SERVICE_DISABLED")) {
      let activationUrl = "https://console.developers.google.com/apis/api/sheets.googleapis.com/overview";
      let projectNumber = "";

      try {
        const parsed = JSON.parse(errorText);
        const details = parsed?.error?.details || [];
        const errorInfo = details.find((detail) => detail["@type"] === "type.googleapis.com/google.rpc.ErrorInfo");
        activationUrl = errorInfo?.metadata?.activationUrl || activationUrl;
        projectNumber = errorInfo?.metadata?.containerInfo || errorInfo?.metadata?.consumer || "";
      } catch {
        // Keep fallback message.
      }

      throw new Error(
        `Google Sheets API is disabled for ${projectNumber || "this Google project"}. Enable it here: ${activationUrl}. Wait a few minutes after enabling, then refresh the dashboard.`
      );
    }

    throw new Error(`Google Sheets request failed with ${response.status}: ${errorText}`);
  }

  return response.json();
}

function normalizeHeader(value) {
  return `${value || ""}`.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function safeString(value) {
  if (value === null || value === undefined) {
    return "";
  }

  return `${value}`.trim();
}

function parseNumber(value) {
  if (value === null || value === undefined || value === "") {
    return 0;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return roundTo6Decimals(value);
  }

  const cleaned = `${value}`.replace(/,/g, "").trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? roundTo6Decimals(parsed) : 0;
}

function roundTo6Decimals(number) {
  if (!Number.isFinite(number)) {
    return 0;
  }

  return Math.round((number + Number.EPSILON) * 1_000_000) / 1_000_000;
}

function roundForDisplay(number) {
  if (!Number.isFinite(number)) {
    return 0;
  }

  return Math.round((number + Number.EPSILON) * 100) / 100;
}

function formatForExport(number) {
  return roundForDisplay(number).toFixed(2);
}

function parseDateValue(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  if (typeof value === "number" && value > 30000 && value < 70000) {
    return new Date((value - 25569) * 86400 * 1000);
  }

  const numeric = Number.parseFloat(`${value}`.trim());
  if (Number.isFinite(numeric) && numeric > 30000 && numeric < 70000) {
    return new Date((numeric - 25569) * 86400 * 1000);
  }

  const timestamp = Date.parse(`${value}`.trim());
  if (Number.isNaN(timestamp)) {
    return null;
  }

  return new Date(timestamp);
}

function formatMonthKey(date) {
  return `${date.toLocaleString("en-US", { month: "long", timeZone: "UTC" })}_${date.getUTCFullYear()}`;
}

function monthNameIndex(value) {
  return [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december"
  ].indexOf(`${value || ""}`.toLowerCase());
}

function parseMonthKey(rawValue, fallbackDate = null) {
  const value = safeString(rawValue);
  if (value) {
    const directDate = parseDateValue(value);
    if (directDate) {
      return formatMonthKey(directDate);
    }

    const normalized = value.replace(/[\s-]+/g, "_");
    const match = normalized.match(/^([A-Za-z]+)_?(\d{4})$/);
    if (!match) {
      return value;
    }

    const monthIndex = monthNameIndex(match[1]);
    if (monthIndex < 0) {
      return value;
    }

    return formatMonthKey(new Date(Date.UTC(Number(match[2]), monthIndex, 1)));
  }

  if (fallbackDate) {
    return formatMonthKey(fallbackDate);
  }

  return "";
}

function parseMonthDate(monthKey) {
  const match = safeString(monthKey).match(/^([A-Za-z]+)_(\d{4})$/);
  if (!match) {
    return null;
  }

  const monthIndex = monthNameIndex(match[1]);
  if (monthIndex < 0) {
    return null;
  }

  return new Date(Date.UTC(Number(match[2]), monthIndex, 1));
}

function getCurrentMonthStartUtc() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function isFutureMonthKey(monthKey) {
  const monthDate = parseMonthDate(monthKey);
  if (!monthDate) {
    return false;
  }

  return monthDate > getCurrentMonthStartUtc();
}

function formatMonthLabel(monthKey) {
  const date = parseMonthDate(monthKey);
  if (!date) {
    return monthKey;
  }

  return date.toLocaleString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  });
}

function monthSorter(left, right) {
  const leftDate = parseMonthDate(left);
  const rightDate = parseMonthDate(right);

  if (!leftDate && !rightDate) {
    return safeString(left).localeCompare(safeString(right));
  }

  if (!leftDate) {
    return -1;
  }

  if (!rightDate) {
    return 1;
  }

  return leftDate - rightDate;
}

function pickDefaultMonth(months) {
  if (!months.length) {
    return "";
  }

  const currentMonthStart = getCurrentMonthStartUtc();
  const datedMonths = months
    .map((month) => ({
      month,
      date: parseMonthDate(month)
    }))
    .filter((entry) => entry.date);

  const current = datedMonths.find(
    (entry) =>
      entry.date.getUTCFullYear() === currentMonthStart.getUTCFullYear() &&
      entry.date.getUTCMonth() === currentMonthStart.getUTCMonth()
  );
  if (current) {
    return current.month;
  }

  const mostRecentPast = [...datedMonths]
    .filter((entry) => entry.date <= currentMonthStart)
    .sort((left, right) => right.date - left.date)[0];
  if (mostRecentPast) {
    return mostRecentPast.month;
  }

  return months.at(-1) || "";
}

function estimateWorkdaysInMonth(monthKey) {
  const monthDate = parseMonthDate(monthKey);
  if (!monthDate) {
    return 22;
  }

  const year = monthDate.getUTCFullYear();
  const month = monthDate.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  let workdays = 0;

  for (let day = 1; day <= lastDay; day += 1) {
    const date = new Date(Date.UTC(year, month, day));
    const weekDay = date.getUTCDay();
    if (weekDay !== 0 && weekDay !== 6) {
      workdays += 1;
    }
  }

  return workdays;
}

function leaveHoursFromType(leaveType) {
  return /half day/i.test(safeString(leaveType)) ? 4 : 8;
}

function detectLeaveHours(...values) {
  const text = values.map((value) => safeString(value)).filter(Boolean).join(" ").toLowerCase();
  if (!text) {
    return 0;
  }

  if (/half\s*day/.test(text)) {
    return 4;
  }

  if (/\bleave\b|\blwp\b|\bsl\b|\bpl\b|\bholiday\b/.test(text)) {
    return 8;
  }

  return 0;
}

function detectDnuLeaveHours(account, leaveType) {
  const accountText = safeString(account).toLowerCase();
  const leaveTypeText = safeString(leaveType);

  if (accountText === "leave") {
    return 8;
  }

  if (!leaveTypeText) {
    return 0;
  }

  return detectLeaveHours(leaveTypeText);
}

function isLeaveRow(account, milestone, comment) {
  const text = `${safeString(account)} ${safeString(milestone)} ${safeString(comment)}`.toLowerCase();
  return /\bleave\b|\blwp\b|\bsl\b|\bpl\b|\bholiday\b|\bhalf\s*day\b/.test(text);
}

function getHeaderName(headers, aliases) {
  const normalizedHeaders = headers.map((header) => ({
    original: safeString(header),
    normalized: normalizeHeader(header)
  }));

  for (const alias of aliases) {
    const exact = normalizedHeaders.find((header) => header.normalized === alias);
    if (exact) {
      return exact.original;
    }
  }

  for (const alias of aliases) {
    const partial = normalizedHeaders.find((header) => header.normalized.includes(alias));
    if (partial) {
      return partial.original;
    }
  }

  return "";
}

function valuesToObjects(values) {
  const [headerRow = [], ...dataRows] = values || [];
  const headers = headerRow.map((value) => safeString(value));

  return dataRows.map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ""])));
}

function processStandardSheet(sheetTitle, values) {
  if (!values?.length) {
    return [];
  }

  const headers = (values[0] || []).map((value) => safeString(value));
  const monthHeader = getHeaderName(headers, STANDARD_COLUMNS.month);
  const dateHeader = getHeaderName(headers, STANDARD_COLUMNS.date);
  const resourceHeader = getHeaderName(headers, STANDARD_COLUMNS.resource);
  const accountHeader = getHeaderName(headers, STANDARD_COLUMNS.account);
  const milestoneHeader = getHeaderName(headers, STANDARD_COLUMNS.milestone);
  const commentHeader = getHeaderName(headers, STANDARD_COLUMNS.comment);
  const platformHeader = getHeaderName(headers, STANDARD_COLUMNS.platform);
  const timeMinHeader = getHeaderName(headers, STANDARD_COLUMNS.timeMin);
  const timeHoursHeader = getHeaderName(headers, STANDARD_COLUMNS.timeHours);

  if (!dateHeader || (!timeMinHeader && !timeHoursHeader)) {
    return [];
  }

  return valuesToObjects(values)
    .map((row) => {
      const month = parseMonthKey(row[monthHeader], parseDateValue(row[dateHeader]));
      const account = safeString(row[accountHeader]) || "Unknown Account";
      const milestone = safeString(row[milestoneHeader]);
      const comment = safeString(row[commentHeader]);
      const platform = safeString(row[platformHeader]) || "Unknown Platform";
      const resource = safeString(row[resourceHeader]) || sheetTitle;
      let timeHours = parseNumber(row[timeHoursHeader]);
      const timeMin = parseNumber(row[timeMinHeader]);

      if (timeHours === 0 && timeMin > 0) {
        timeHours = roundTo6Decimals(timeMin / 60);
      }

      if (!month || timeHours <= 0) {
        return null;
      }

      return {
        month,
        resource,
        account,
        platform,
        timeHours,
        isLeave: isLeaveRow(account, milestone, comment),
        sourceSheet: sheetTitle
      };
    })
    .filter(Boolean);
}

function processDnuSheet(values) {
  if (!values?.length) {
    return [];
  }

  const headers = (values[0] || []).map((value) => safeString(value));
  const monthHeader = getHeaderName(headers, DNU_COLUMNS.month);
  const dateHeader = getHeaderName(headers, DNU_COLUMNS.date);
  const resourceHeader = getHeaderName(headers, DNU_COLUMNS.resource);
  const accountHeader = getHeaderName(headers, DNU_COLUMNS.account);
  const milestoneHeader = getHeaderName(headers, DNU_COLUMNS.milestone);
  const platformHeader = getHeaderName(headers, DNU_COLUMNS.platform);
  const leaveTypeHeader = getHeaderName(headers, DNU_COLUMNS.leaveType);

  return valuesToObjects(values)
    .map((row) => {
      const date = parseDateValue(row[dateHeader]);
      const month = parseMonthKey(row[monthHeader], date);
      const resource = safeString(row[resourceHeader]);
      const account = safeString(row[accountHeader]) || "Leave";
      const milestone = safeString(row[milestoneHeader]);
      const platform = safeString(row[platformHeader]) || "Leave";
      const rawLeaveType = safeString(row[leaveTypeHeader]);
      const leaveHours = detectDnuLeaveHours(account, rawLeaveType);
      const leaveType = rawLeaveType || milestone || account || "Leave";

      if (!month || !resource || leaveHours <= 0) {
        return null;
      }

      return {
        month,
        resource,
        account,
        platform,
        timeHours: leaveHours,
        isLeave: true,
        sourceSheet: "DNU",
        sourcePriority: 1,
        leaveType,
        dateKey: date ? date.toISOString().slice(0, 10) : ""
      };
    })
    .filter(Boolean);
}

function processLeavesTrackerSheet(values) {
  if (!values?.length) {
    return [];
  }

  const headers = (values[0] || []).map((value) => safeString(value));
  const monthHeader = getHeaderName(headers, LEAVES_TRACKER_COLUMNS.month);
  const dateHeader = getHeaderName(headers, LEAVES_TRACKER_COLUMNS.date);
  const resourceHeader = getHeaderName(headers, LEAVES_TRACKER_COLUMNS.resource);
  const leaveTypeHeader = getHeaderName(headers, LEAVES_TRACKER_COLUMNS.leaveType);

  return valuesToObjects(values)
    .map((row) => {
      const date = parseDateValue(row[dateHeader]);
      const month = parseMonthKey(row[monthHeader], date);
      const resource = safeString(row[resourceHeader]);
      const leaveType = safeString(row[leaveTypeHeader]) || "Leave";

      if (!month || !resource) {
        return null;
      }

      return {
        month,
        resource,
        account: "Leave",
        platform: leaveType || "Leave",
        timeHours: leaveHoursFromType(leaveType),
        isLeave: true,
        sourceSheet: "Leaves Tracker",
        sourcePriority: 2,
        leaveType,
        dateKey: date ? date.toISOString().slice(0, 10) : ""
      };
    })
    .filter(Boolean);
}

function dedupeLeaveRows(rows) {
  const map = new Map();

  rows.forEach((row) => {
    const key = `${row.month}|${row.resource.toLowerCase()}|${row.dateKey || ""}`;
    const existing = map.get(key);
    const existingPriority = existing?.sourcePriority || 0;
    const rowPriority = row?.sourcePriority || 0;

    if (!existing || rowPriority > existingPriority || (rowPriority === existingPriority && row.timeHours > existing.timeHours)) {
      map.set(key, row);
    }
  });

  return [...map.values()];
}

function quoteSheetTitle(title) {
  return `'${safeString(title).replace(/'/g, "''")}'`;
}

async function fetchSpreadsheetBundle(spreadsheetId, accessToken, serviceAccountEmail) {
  const metadata = await googleJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=properties.title,sheets.properties.title`,
    accessToken
  );
  const sheetTitles = (metadata.sheets || []).map((sheet) => sheet.properties?.title).filter(Boolean);

  if (!sheetTitles.length) {
    throw new Error("The spreadsheet does not contain any sheets.");
  }

  const params = new URLSearchParams({
    valueRenderOption: "UNFORMATTED_VALUE",
    dateTimeRenderOption: "SERIAL_NUMBER"
  });

  sheetTitles.forEach((title) => {
    params.append("ranges", `${quoteSheetTitle(title)}!A:Z`);
  });

  const valuesResponse = await googleJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${params.toString()}`,
    accessToken
  );

  return {
    id: spreadsheetId,
    title: metadata.properties?.title || "Untitled spreadsheet",
    serviceAccountEmail,
    sheets: sheetTitles.map((title, index) => ({
      title,
      values: valuesResponse.valueRanges?.[index]?.values || []
    }))
  };
}

function parseWorkbook(spreadsheet) {
  const taskRows = [];
  const dnuRows = [];
  const leavesTrackerRows = [];
  const resources = new Set();
  const accounts = new Set();
  const platforms = new Set();
  const months = new Set();

  spreadsheet.sheets.forEach((sheet) => {
    const title = safeString(sheet.title);
    if (!title || SKIP_SHEETS.includes(title)) {
      return;
    }

    if (normalizeHeader(title) === "dnu") {
      dnuRows.push(...processDnuSheet(sheet.values));
      return;
    }

    if (normalizeHeader(title) === "leavestracker") {
      leavesTrackerRows.push(...processLeavesTrackerSheet(sheet.values));
      return;
    }

    const parsedRows = processStandardSheet(title, sheet.values);
    if (!parsedRows.length) {
      return;
    }

    resources.add(title);
    parsedRows.forEach((row) => {
      taskRows.push(row);
      months.add(row.month);
      if (row.account) {
        accounts.add(row.account);
      }
      if (row.platform) {
        platforms.add(row.platform);
      }
    });
  });

  const leaveRows = dedupeLeaveRows(leavesTrackerRows.length ? leavesTrackerRows : dnuRows);
  leaveRows.forEach((row) => {
    months.add(row.month);
    if (row.account) {
      accounts.add(row.account);
    }
    if (row.platform) {
      platforms.add(row.platform);
    }
  });

  const allRows = [...taskRows, ...leaveRows];
  const allMonths = [...new Set(allRows.map((row) => row.month).filter(Boolean))].sort(monthSorter);
  const visibleMonths = allMonths.filter((month) => !isFutureMonthKey(month));
  const allResources = [...new Set(allRows.map((row) => row.resource).filter(Boolean))];
  const allAccounts = [...new Set(allRows.map((row) => row.account).filter(Boolean))].sort();
  const allPlatforms = [...new Set(allRows.map((row) => row.platform).filter(Boolean))].sort();
  const sortedResources = allResources.sort((left, right) => {
    const leftBillable = RESOURCE_CONFIG.isBillable(left);
    const rightBillable = RESOURCE_CONFIG.isBillable(right);
    if (leftBillable && !rightBillable) {
      return -1;
    }
    if (!leftBillable && rightBillable) {
      return 1;
    }
    return left.localeCompare(right);
  });

  return {
    spreadsheetTitle: spreadsheet.title,
    spreadsheetId: spreadsheet.id,
    serviceAccountEmail: spreadsheet.serviceAccountEmail,
    rows: allRows,
    months: allMonths,
    visibleMonths,
    resources: sortedResources,
    accounts: allAccounts,
    platforms: allPlatforms,
    defaultMonth: pickDefaultMonth(visibleMonths)
  };
}

async function getWorkbookContext(forceRefresh = false) {
  if (!forceRefresh) {
    const cached = getCached("workbook-context");
    if (cached) {
      return cached;
    }
  }

  const [config, serviceAccount] = await Promise.all([loadConfig(), findServiceAccount()]);
  const spreadsheetId = parseSpreadsheetId(config.spreadsheetId || config.spreadsheetUrl);

  if (!spreadsheetId) {
    throw new Error("Add your spreadsheet URL or spreadsheet ID in dashboard.config.json before loading the dashboard.");
  }

  const accessToken = await getAccessToken(serviceAccount);
  const spreadsheet = await fetchSpreadsheetBundle(spreadsheetId, accessToken, serviceAccount.client_email);
  const workbook = parseWorkbook(spreadsheet);
  const context = {
    config,
    workbook
  };

  setCached("workbook-context", context, CACHE_TTL.workbook);
  return context;
}

function buildFilterHash(filters) {
  const filterString = JSON.stringify({
    month: filters.month || "",
    accounts: [...(filters.accounts || [])].sort(),
    resource: filters.resource || "",
    platforms: [...(filters.platforms || [])].sort(),
    includeFutureMonths: Boolean(filters.includeFutureMonths)
  });

  return crypto.createHash("sha1").update(filterString).digest("hex");
}

function normalizeFilters(filters = {}) {
  return {
    month: safeString(filters.month),
    accounts: [...new Set((filters.accounts || []).map((value) => safeString(value)).filter(Boolean))],
    resource: safeString(filters.resource),
    platforms: [...new Set((filters.platforms || []).map((value) => safeString(value)).filter(Boolean))],
    includeFutureMonths: Boolean(filters.includeFutureMonths)
  };
}

function matchesResource(rowResource, resourceFilter) {
  if (!resourceFilter || resourceFilter.toLowerCase() === "all resources") {
    return true;
  }

  const left = safeString(rowResource).toLowerCase();
  const right = safeString(resourceFilter).toLowerCase();
  return left === right || left.includes(right);
}

function filterRows(rows, filters, options = {}) {
  const ignoreMonth = Boolean(options.ignoreMonth);
  const accountSet = filters.accounts.length
    ? new Set(filters.accounts.map((value) => value.toLowerCase()))
    : null;
  const platformSet = filters.platforms.length
    ? new Set(filters.platforms.map((value) => value.toLowerCase()))
    : null;

  return rows.filter((row) => {
    if (!filters.includeFutureMonths && isFutureMonthKey(row.month)) {
      return false;
    }

    if (!ignoreMonth && filters.month && row.month !== filters.month) {
      return false;
    }

    if (accountSet && !accountSet.has(safeString(row.account).toLowerCase())) {
      return false;
    }

    if (platformSet && !platformSet.has(safeString(row.platform).toLowerCase())) {
      return false;
    }

    if (!matchesResource(row.resource, filters.resource)) {
      return false;
    }

    return true;
  });
}

function calculateAccountTotals(data) {
  const accountMap = new Map();

  data.forEach((row) => {
    if (row.isLeave) {
      return;
    }

    accountMap.set(row.account, roundTo6Decimals((accountMap.get(row.account) || 0) + row.timeHours));
  });

  return [...accountMap.entries()]
    .map(([account, hours]) => ({
      account: account || "Unknown",
      hours: roundForDisplay(hours)
    }))
    .sort((left, right) => right.hours - left.hours);
}

function calculateAccountPlatformBreakdown(data) {
  const groups = new Map();

  data.forEach((row) => {
    if (row.isLeave) {
      return;
    }

    const accountMap = groups.get(row.account) || new Map();
    accountMap.set(row.platform, roundTo6Decimals((accountMap.get(row.platform) || 0) + row.timeHours));
    groups.set(row.account, accountMap);
  });

  return Object.fromEntries(
    [...groups.entries()].map(([account, platformMap]) => [
      account,
      [...platformMap.entries()]
        .map(([platform, hours]) => ({
          platform: platform || "Unknown",
          hours: roundForDisplay(hours)
        }))
        .sort((left, right) => right.hours - left.hours)
    ])
  );
}

function calculateResourceTotals(data) {
  const resourceMap = new Map();

  data.forEach((row) => {
    const current = resourceMap.get(row.resource) || {
      total: 0,
      work: 0,
      leave: 0,
      distributed: 0,
      actual: 0
    };

    current.total = roundTo6Decimals(current.total + row.timeHours);
    if (row.isLeave) {
      current.leave = roundTo6Decimals(current.leave + row.timeHours);
    } else {
      current.work = roundTo6Decimals(current.work + row.timeHours);
      if (row.isDistributed) {
        current.distributed = roundTo6Decimals(current.distributed + row.timeHours);
      } else {
        current.actual = roundTo6Decimals(current.actual + row.timeHours);
      }
    }

    resourceMap.set(row.resource, current);
  });

  return [...resourceMap.entries()]
    .map(([resource, item]) => ({
      resource,
      hours: roundForDisplay(item.total),
      workHours: roundForDisplay(item.work),
      leaveHours: roundForDisplay(item.leave),
      distributedHours: roundForDisplay(item.distributed),
      actualHours: roundForDisplay(item.actual),
      isBillable: RESOURCE_CONFIG.isBillable(resource)
    }))
    .sort((left, right) => {
      if (left.isBillable && !right.isBillable) {
        return -1;
      }
      if (!left.isBillable && right.isBillable) {
        return 1;
      }
      return right.hours - left.hours;
    });
}

function calculateAccountResourceBreakdown(data) {
  const groups = new Map();

  data.forEach((row) => {
    if (row.isLeave) {
      return;
    }

    const accountMap = groups.get(row.account) || new Map();
    const current = accountMap.get(row.resource) || {
      hours: 0,
      actual: 0,
      distributed: 0
    };

    current.hours = roundTo6Decimals(current.hours + row.timeHours);
    if (row.isDistributed) {
      current.distributed = roundTo6Decimals(current.distributed + row.timeHours);
    } else {
      current.actual = roundTo6Decimals(current.actual + row.timeHours);
    }

    accountMap.set(row.resource, current);
    groups.set(row.account, accountMap);
  });

  return Object.fromEntries(
    [...groups.entries()].map(([account, resourceMap]) => [
      account,
      [...resourceMap.entries()]
        .map(([resource, item]) => ({
          resource,
          hours: roundForDisplay(item.hours),
          actualHours: roundForDisplay(item.actual),
          distributedHours: roundForDisplay(item.distributed),
          isBillable: RESOURCE_CONFIG.isBillable(resource)
        }))
        .sort((left, right) => right.hours - left.hours)
    ])
  );
}

function calculatePlatformDistribution(data) {
  const platformMap = new Map();

  data.forEach((row) => {
    if (row.isLeave) {
      return;
    }

    platformMap.set(row.platform, roundTo6Decimals((platformMap.get(row.platform) || 0) + row.timeHours));
  });

  return [...platformMap.entries()]
    .map(([platform, hours]) => ({
      platform: platform || "Unknown",
      hours: roundForDisplay(hours)
    }))
    .sort((left, right) => right.hours - left.hours)
    .slice(0, 10);
}

function createEmptyKpis() {
  return {
    totalHours: 0,
    workHours: 0,
    leaveHours: 0,
    activeResources: 0,
    billableResources: 0,
    nonBillableResources: 0,
    avgHoursPerResource: 0,
    utilizationRate: 0
  };
}

function calculateUtilizationRate(data, monthFilter) {
  const billableWorkRows = data.filter((row) => !row.isLeave && RESOURCE_CONFIG.isBillable(row.resource));
  if (!billableWorkRows.length) {
    return 0;
  }

  if (monthFilter) {
    const uniqueBillable = new Set(billableWorkRows.map((row) => row.resource)).size;
    const capacity = estimateWorkdaysInMonth(monthFilter) * 8 * uniqueBillable;
    const workHours = billableWorkRows.reduce((sum, row) => sum + row.timeHours, 0);
    return capacity > 0 ? roundForDisplay((workHours / capacity) * 100) : 0;
  }

  const monthGroups = new Map();
  billableWorkRows.forEach((row) => {
    const group = monthGroups.get(row.month) || {
      resources: new Set(),
      workHours: 0
    };
    group.resources.add(row.resource);
    group.workHours = roundTo6Decimals(group.workHours + row.timeHours);
    monthGroups.set(row.month, group);
  });

  let totalCapacity = 0;
  let totalWorkHours = 0;
  monthGroups.forEach((group, month) => {
    totalCapacity += estimateWorkdaysInMonth(month) * 8 * group.resources.size;
    totalWorkHours += group.workHours;
  });

  return totalCapacity > 0 ? roundForDisplay((totalWorkHours / totalCapacity) * 100) : 0;
}

function calculateKpis(data, monthFilter) {
  if (!data.length) {
    return createEmptyKpis();
  }

  const totalHours = data.reduce((sum, row) => roundTo6Decimals(sum + row.timeHours), 0);
  const leaveHours = data
    .filter((row) => row.isLeave)
    .reduce((sum, row) => roundTo6Decimals(sum + row.timeHours), 0);
  const workHours = roundTo6Decimals(totalHours - leaveHours);
  const resources = [...new Set(data.map((row) => row.resource).filter(Boolean))];
  const billableResources = resources.filter((resource) => RESOURCE_CONFIG.isBillable(resource));
  const nonBillableResources = resources.filter((resource) => RESOURCE_CONFIG.isNonBillable(resource));

  return {
    totalHours: roundForDisplay(totalHours),
    workHours: roundForDisplay(workHours),
    leaveHours: roundForDisplay(leaveHours),
    activeResources: resources.length,
    billableResources: billableResources.length,
    nonBillableResources: nonBillableResources.length,
    avgHoursPerResource: resources.length ? roundForDisplay(workHours / resources.length) : 0,
    utilizationRate: calculateUtilizationRate(data, monthFilter)
  };
}

function calculateTimeSeries(rows, filters, allMonths) {
  const rowsWithoutMonth = filterRows(rows, filters, { ignoreMonth: true });
  const grouped = new Map();

  rowsWithoutMonth.forEach((row) => {
    const bucket = grouped.get(row.month) || {
      totalHours: 0,
      workHours: 0,
      leaveHours: 0
    };
    bucket.totalHours = roundTo6Decimals(bucket.totalHours + row.timeHours);
    if (row.isLeave) {
      bucket.leaveHours = roundTo6Decimals(bucket.leaveHours + row.timeHours);
    } else {
      bucket.workHours = roundTo6Decimals(bucket.workHours + row.timeHours);
    }
    grouped.set(row.month, bucket);
  });

  let monthsToInclude = [...allMonths];
  if (filters.month) {
    const selectedIndex = monthsToInclude.indexOf(filters.month);
    if (selectedIndex >= 0) {
      monthsToInclude = monthsToInclude.slice(Math.max(0, selectedIndex - 3), Math.min(monthsToInclude.length, selectedIndex + 4));
    }
  } else {
    monthsToInclude = monthsToInclude.slice(-12);
  }

  return monthsToInclude.map((month) => {
    const bucket = grouped.get(month) || { totalHours: 0, workHours: 0, leaveHours: 0 };
    return {
      month,
      label: formatMonthLabel(month),
      hours: roundForDisplay(bucket.totalHours),
      workHours: roundForDisplay(bucket.workHours),
      leaveHours: roundForDisplay(bucket.leaveHours)
    };
  });
}

function buildBillableMetrics(finalData, filters) {
  const billableData = finalData.filter((row) => RESOURCE_CONFIG.isBillable(row.resource) && !row.isLeave);
  const nonBillableData = finalData.filter((row) => RESOURCE_CONFIG.isNonBillable(row.resource) && !row.isLeave);
  const distributionPool = filters.resource
    ? [filters.resource].filter((resource) => RESOURCE_CONFIG.isBillable(resource))
    : RESOURCE_CONFIG.getAllBillable();

  const enhancedBillableData = [...billableData];
  const nonBillableByAccount = calculateAccountTotals(nonBillableData);
  const distributionDetails = {
    totalNonBillableHours: roundForDisplay(nonBillableByAccount.reduce((sum, item) => sum + item.hours, 0)),
    accountDistribution: {},
    resourceDistribution: {},
    accountResourceDistribution: {},
    nonBillableResources: [...new Set(nonBillableData.map((row) => row.resource))].sort(),
    billableResourceCount: distributionPool.length,
    hoursPerResource: distributionPool.length
      ? roundForDisplay(nonBillableByAccount.reduce((sum, item) => sum + item.hours, 0) / distributionPool.length)
      : 0
  };

  nonBillableByAccount.forEach((item) => {
    distributionDetails.accountDistribution[item.account] = roundForDisplay(item.hours);
    const resourcesForAccount = [...new Set(
      billableData.filter((row) => row.account === item.account).map((row) => row.resource)
    )].filter((resource) => !filters.resource || resource.toLowerCase() === filters.resource.toLowerCase());
    const targets = resourcesForAccount.length ? resourcesForAccount : distributionPool;

    if (!targets.length || item.hours <= 0) {
      return;
    }

    const hoursPerResource = roundTo6Decimals(item.hours / targets.length);
    targets.forEach((resource) => {
      enhancedBillableData.push({
        month: filters.month || "",
        resource,
        account: item.account,
        platform: "Distributed Hours",
        timeHours: hoursPerResource,
        isLeave: false,
        isDistributed: true,
        sourceSheet: "Distribution"
      });

      distributionDetails.resourceDistribution[resource] = roundForDisplay(
        (distributionDetails.resourceDistribution[resource] || 0) + hoursPerResource
      );
      if (!distributionDetails.accountResourceDistribution[item.account]) {
        distributionDetails.accountResourceDistribution[item.account] = {};
      }
      distributionDetails.accountResourceDistribution[item.account][resource] = roundForDisplay(
        (distributionDetails.accountResourceDistribution[item.account][resource] || 0) + hoursPerResource
      );
    });
  });

  return {
    billableData,
    nonBillableData,
    enhancedBillableData,
    billableAccountTotals: calculateAccountTotals(enhancedBillableData),
    billableAccountResourceBreakdown: calculateAccountResourceBreakdown(enhancedBillableData),
    billableResourceTotals: calculateResourceTotals(enhancedBillableData),
    billableKpis: calculateKpis(enhancedBillableData, filters.month),
    billableRawAccountTotals: calculateAccountTotals(billableData),
    billableRawAccountResourceBreakdown: calculateAccountResourceBreakdown(billableData),
    distributionDetails
  };
}

function buildDashboardPayload(workbook, rawFilters, options = {}) {
  const filters = normalizeFilters(rawFilters);
  const forceRefresh = Boolean(options.forceRefresh);
  const cacheKey = `query:${buildFilterHash(filters)}`;
  if (!forceRefresh) {
    const cached = getCached(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const finalData = filterRows(workbook.rows, filters);
  const accountTotals = calculateAccountTotals(finalData);
  const accountPlatformBreakdown = calculateAccountPlatformBreakdown(finalData);
  const resourceTotals = calculateResourceTotals(finalData);
  const accountResourceBreakdown = calculateAccountResourceBreakdown(finalData);
  const kpis = calculateKpis(finalData, filters.month);
  const monthsForView = filters.includeFutureMonths ? workbook.months : workbook.visibleMonths;
  const timeseries = calculateTimeSeries(workbook.rows, filters, monthsForView);
  const platformDistribution = calculatePlatformDistribution(finalData);
  const billableMetrics = buildBillableMetrics(finalData, filters);

  const result = {
    success: true,
    filters,
    hasEmptyData: finalData.length === 0,
    spreadsheetTitle: workbook.spreadsheetTitle,
    timestamp: new Date().toISOString(),
    months: monthsForView,
    allMonths: workbook.months,
    defaultMonth: workbook.defaultMonth,
    resourceConfig: {
      billable: RESOURCE_CONFIG.getAllBillable(),
      nonBillable: RESOURCE_CONFIG.getAllNonBillable()
    },
    accountTotals,
    accountPlatformBreakdown,
    resourceTotals,
    accountResourceBreakdown,
    kpis,
    timeseries,
    platformDistribution,
    billableAccountTotals: billableMetrics.billableAccountTotals,
    billableAccountResourceBreakdown: billableMetrics.billableAccountResourceBreakdown,
    billableResourceTotals: billableMetrics.billableResourceTotals,
    billableRawAccountTotals: billableMetrics.billableRawAccountTotals,
    billableRawAccountResourceBreakdown: billableMetrics.billableRawAccountResourceBreakdown,
    billableKpis: billableMetrics.billableKpis,
    distributionDetails: billableMetrics.distributionDetails,
    billableResources: RESOURCE_CONFIG.getAllBillable(),
    nonBillableResources: RESOURCE_CONFIG.getAllNonBillable(),
    totalRows: workbook.rows.length,
    filteredRows: finalData.length,
    billableRows: billableMetrics.billableData.length,
    nonBillableRows: billableMetrics.nonBillableData.length,
    selectedAccounts: filters.accounts
  };

  if (!forceRefresh) {
    setCached(cacheKey, result, CACHE_TTL.query);
  }
  return result;
}

function generateCsv(rows, headers) {
  const escapeCsv = (value) => {
    const stringValue = safeString(value);
    if (stringValue.includes(",") || stringValue.includes('"') || stringValue.includes("\n")) {
      return `"${stringValue.replace(/"/g, '""')}"`;
    }
    return stringValue;
  };

  return [
    headers.join(","),
    ...rows.map((row) => headers.map((header) => escapeCsv(row[header])).join(","))
  ].join("\n");
}

function buildCsvSection(title, headers, rows) {
  const headerLine = headers.join(",");
  const bodyLines = rows.length
    ? rows.map((row) => headers.map((header) => {
      const stringValue = safeString(row[header]);
      if (stringValue.includes(",") || stringValue.includes('"') || stringValue.includes("\n")) {
        return `"${stringValue.replace(/"/g, '""')}"`;
      }
      return stringValue;
    }).join(","))
    : [headers.map((header, index) => {
      if (index === 0) {
        return "No data";
      }
      return "";
    }).join(",")];

  return [
    `Section,${title}`,
    headerLine,
    ...bodyLines
  ].join("\n");
}

function buildDashboardCsvPayload(dashboardData) {
  const filters = dashboardData.filters || {};
  const sections = [];

  sections.push(buildCsvSection("Dashboard Filters", ["Field", "Value"], [
    { Field: "Spreadsheet", Value: dashboardData.spreadsheetTitle || "Unknown" },
    { Field: "Generated At", Value: dashboardData.timestamp || "" },
    { Field: "Selected Month", Value: filters.month || "All Months" },
    { Field: "Selected Accounts", Value: filters.accounts?.length ? filters.accounts.join(" | ") : "All Accounts" },
    { Field: "Selected Platforms", Value: filters.platforms?.length ? filters.platforms.join(" | ") : "All Platforms" },
    { Field: "Selected Resource", Value: filters.resource || "All Resources" },
    { Field: "Include Future Months", Value: filters.includeFutureMonths ? "Yes" : "No" },
    { Field: "Total Rows", Value: dashboardData.totalRows ?? 0 },
    { Field: "Filtered Rows", Value: dashboardData.filteredRows ?? 0 },
    { Field: "Billable Rows", Value: dashboardData.billableRows ?? 0 },
    { Field: "Non-Billable Rows", Value: dashboardData.nonBillableRows ?? 0 }
  ]));

  sections.push(buildCsvSection("Overview KPIs", ["Metric", "Value"], [
    { Metric: "Total Hours", Value: formatForExport(dashboardData.kpis?.totalHours ?? 0) },
    { Metric: "Work Hours", Value: formatForExport(dashboardData.kpis?.workHours ?? 0) },
    { Metric: "Leave Hours", Value: formatForExport(dashboardData.kpis?.leaveHours ?? 0) },
    { Metric: "Active Resources", Value: dashboardData.kpis?.activeResources ?? 0 },
    { Metric: "Billable Resources", Value: dashboardData.kpis?.billableResources ?? 0 },
    { Metric: "Non-Billable Resources", Value: dashboardData.kpis?.nonBillableResources ?? 0 },
    { Metric: "Avg Hours Per Resource", Value: formatForExport(dashboardData.kpis?.avgHoursPerResource ?? 0) },
    { Metric: "Utilization Rate", Value: formatForExport(dashboardData.kpis?.utilizationRate ?? 0) }
  ]));

  sections.push(buildCsvSection("Account Total Time", ["Account", "Hours"], (
    dashboardData.accountTotals || []
  ).map((item) => ({
    Account: item.account,
    Hours: formatForExport(item.hours)
  }))));

  sections.push(buildCsvSection("Account Platform Breakdown", ["Account", "Platform", "Hours"], (
    Object.entries(dashboardData.accountPlatformBreakdown || {}).flatMap(([account, platforms]) =>
      platforms.map((platform) => ({
        Account: account,
        Platform: platform.platform,
        Hours: formatForExport(platform.hours)
      }))
    )
  )));

  sections.push(buildCsvSection("Resource Utilization", ["Resource", "Total Hours", "Work Hours", "Leave Hours", "Billable"], (
    dashboardData.resourceTotals || []
  ).map((item) => ({
    Resource: item.resource,
    "Total Hours": formatForExport(item.hours),
    "Work Hours": formatForExport(item.workHours),
    "Leave Hours": formatForExport(item.leaveHours),
    Billable: item.isBillable ? "Yes" : "No"
  }))));

  sections.push(buildCsvSection("Account Resource Breakdown", ["Account", "Resource", "Hours", "Billable"], (
    Object.entries(dashboardData.accountResourceBreakdown || {}).flatMap(([account, resources]) =>
      resources.map((resource) => ({
        Account: account,
        Resource: resource.resource,
        Hours: formatForExport(resource.hours),
        Billable: resource.isBillable ? "Yes" : "No"
      }))
    )
  )));

  sections.push(buildCsvSection("Monthly Trend", ["Month", "Label", "Total Hours", "Work Hours", "Leave Hours"], (
    dashboardData.timeseries || []
  ).map((item) => ({
    Month: item.month,
    Label: item.label || formatMonthLabel(item.month),
    "Total Hours": formatForExport(item.hours),
    "Work Hours": formatForExport(item.workHours),
    "Leave Hours": formatForExport(item.leaveHours)
  }))));

  sections.push(buildCsvSection("Platform Distribution", ["Platform", "Hours"], (
    dashboardData.platformDistribution || []
  ).map((item) => ({
    Platform: item.platform,
    Hours: formatForExport(item.hours)
  }))));

  sections.push(buildCsvSection("Billable KPIs", ["Metric", "Value"], [
    { Metric: "Total Hours", Value: formatForExport(dashboardData.billableKpis?.totalHours ?? 0) },
    { Metric: "Work Hours", Value: formatForExport(dashboardData.billableKpis?.workHours ?? 0) },
    { Metric: "Leave Hours", Value: formatForExport(dashboardData.billableKpis?.leaveHours ?? 0) },
    { Metric: "Active Resources", Value: dashboardData.billableKpis?.activeResources ?? 0 },
    { Metric: "Avg Hours Per Resource", Value: formatForExport(dashboardData.billableKpis?.avgHoursPerResource ?? 0) },
    { Metric: "Utilization Rate", Value: formatForExport(dashboardData.billableKpis?.utilizationRate ?? 0) }
  ]));

  sections.push(buildCsvSection("Billable Resource Utilization", ["Resource", "Total Hours", "Actual Hours", "Distributed Hours", "Work Hours", "Leave Hours"], (
    dashboardData.billableResourceTotals || []
  ).map((item) => ({
    Resource: item.resource,
    "Total Hours": formatForExport(item.hours),
    "Actual Hours": formatForExport(item.actualHours),
    "Distributed Hours": formatForExport(item.distributedHours),
    "Work Hours": formatForExport(item.workHours),
    "Leave Hours": formatForExport(item.leaveHours)
  }))));

  sections.push(buildCsvSection("Billable Account Resource", ["Account", "Resource", "Total Hours", "Actual Hours", "Distributed Hours"], (
    Object.entries(dashboardData.billableAccountResourceBreakdown || {}).flatMap(([account, resources]) =>
      resources.map((resource) => ({
        Account: account,
        Resource: resource.resource,
        "Total Hours": formatForExport(resource.hours),
        "Actual Hours": formatForExport(resource.actualHours),
        "Distributed Hours": formatForExport(resource.distributedHours)
      }))
    )
  )));

  sections.push(buildCsvSection("Resource Classification", ["Type", "Resource"], [
    ...(dashboardData.billableResources || []).map((resource) => ({ Type: "Billable", Resource: resource })),
    ...(dashboardData.nonBillableResources || []).map((resource) => ({ Type: "Non-Billable", Resource: resource }))
  ]));

  sections.push(buildCsvSection("Distribution Summary", ["Metric", "Value"], [
    { Metric: "Total Non-Billable Hours", Value: formatForExport(dashboardData.distributionDetails?.totalNonBillableHours ?? 0) },
    { Metric: "Billable Resource Count", Value: dashboardData.distributionDetails?.billableResourceCount ?? 0 },
    { Metric: "Hours Per Resource", Value: formatForExport(dashboardData.distributionDetails?.hoursPerResource ?? 0) },
    { Metric: "Non-Billable Resources", Value: (dashboardData.distributionDetails?.nonBillableResources || []).join(" | ") || "None" }
  ]));

  sections.push(buildCsvSection("Distribution By Account", ["Account", "Hours"], (
    Object.entries(dashboardData.distributionDetails?.accountDistribution || {}).map(([account, hours]) => ({
      Account: account,
      Hours: formatForExport(hours)
    }))
  )));

  sections.push(buildCsvSection("Distribution By Resource", ["Resource", "Hours"], (
    Object.entries(dashboardData.distributionDetails?.resourceDistribution || {}).map(([resource, hours]) => ({
      Resource: resource,
      Hours: formatForExport(hours)
    }))
  )));

  sections.push(buildCsvSection("Distribution By Account Resource", ["Account", "Resource", "Distributed Hours"], (
    Object.entries(dashboardData.distributionDetails?.accountResourceDistribution || {}).flatMap(([account, resources]) =>
      Object.entries(resources).map(([resource, hours]) => ({
        Account: account,
        Resource: resource,
        "Distributed Hours": formatForExport(hours)
      }))
    )
  )));

  return sections.join("\n\n");
}

function buildCsvPayload(dashboardData, cardType) {
  switch (cardType) {
    case "dashboardAll":
      return buildDashboardCsvPayload(dashboardData);

    case "accountTotal":
      return generateCsv(
        dashboardData.accountTotals.map((item) => ({
          Account: item.account,
          Hours: formatForExport(item.hours)
        })),
        ["Account", "Hours"]
      );

    case "resourceUtilization":
      return generateCsv(
        dashboardData.resourceTotals.map((item) => ({
          Resource: item.resource,
          "Total Hours": formatForExport(item.hours),
          "Work Hours": formatForExport(item.workHours),
          "Leave Hours": formatForExport(item.leaveHours),
          Billable: item.isBillable ? "Yes" : "No"
        })),
        ["Resource", "Total Hours", "Work Hours", "Leave Hours", "Billable"]
      );

    case "accountPlatform":
      return generateCsv(
        Object.entries(dashboardData.accountPlatformBreakdown).flatMap(([account, platforms]) =>
          platforms.map((platform) => ({
            Account: account,
            Platform: platform.platform,
            Hours: formatForExport(platform.hours)
          }))
        ),
        ["Account", "Platform", "Hours"]
      );

    case "accountResource":
      return generateCsv(
        Object.entries(dashboardData.accountResourceBreakdown).flatMap(([account, resources]) =>
          resources.map((resource) => ({
            Account: account,
            Resource: resource.resource,
            Hours: formatForExport(resource.hours),
            Billable: resource.isBillable ? "Yes" : "No"
          }))
        ),
        ["Account", "Resource", "Hours", "Billable"]
      );

    case "billableResourceUtilization":
      return generateCsv(
        dashboardData.billableResourceTotals.map((item) => ({
          Resource: item.resource,
          "Total Hours": formatForExport(item.hours),
          "Actual Hours": formatForExport(item.actualHours),
          "Distributed Hours": formatForExport(item.distributedHours),
          "Work Hours": formatForExport(item.workHours),
          "Leave Hours": formatForExport(item.leaveHours)
        })),
        ["Resource", "Total Hours", "Actual Hours", "Distributed Hours", "Work Hours", "Leave Hours"]
      );

    case "billableAccountResource":
      return generateCsv(
        Object.entries(dashboardData.billableAccountResourceBreakdown).flatMap(([account, resources]) =>
          resources.map((resource) => ({
            Account: account,
            Resource: resource.resource,
            "Total Hours": formatForExport(resource.hours),
            "Actual Hours": formatForExport(resource.actualHours),
            "Distributed Hours": formatForExport(resource.distributedHours)
          }))
        ),
        ["Account", "Resource", "Total Hours", "Actual Hours", "Distributed Hours"]
      );

    default:
      throw new Error(`Invalid card type: ${cardType}`);
  }
}

async function getDashboardConfig(forceRefresh = false) {
  if (!forceRefresh) {
    const cached = getCached("dashboard-config");
    if (cached) {
      return cached;
    }
  }

  const { workbook, config } = await getWorkbookContext(forceRefresh);
  const payload = {
    success: true,
    spreadsheetTitle: workbook.spreadsheetTitle,
    spreadsheetId: workbook.spreadsheetId,
    serviceAccountEmail: workbook.serviceAccountEmail,
    resources: workbook.resources,
    months: workbook.visibleMonths,
    allMonths: workbook.months,
    accounts: workbook.accounts,
    platforms: workbook.platforms,
    defaultMonth: workbook.defaultMonth,
    includeFutureMonths: Boolean(config.includeFutureMonths),
    thresholds: config.thresholds,
    resourceConfig: {
      billable: RESOURCE_CONFIG.getAllBillable(),
      nonBillable: RESOURCE_CONFIG.getAllNonBillable()
    },
    timestamp: new Date().toISOString()
  };

  setCached("dashboard-config", payload, CACHE_TTL.config);
  return payload;
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

function sendText(response, statusCode, contentType, payload, extraHeaders = {}) {
  response.writeHead(statusCode, {
    "content-type": contentType,
    "cache-control": "no-store",
    ...extraHeaders
  });
  response.end(payload);
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString("utf8");
}

async function serveStatic(response, pathname) {
  const relativePath = pathname === "/" ? "index.html" : pathname.slice(1);
  const filePath = path.join(publicDir, relativePath);

  if (!filePath.startsWith(publicDir)) {
    sendJson(response, 403, { error: "Forbidden" });
    return;
  }

  try {
    const content = await readFile(filePath);
    const extension = path.extname(filePath);

    response.writeHead(200, {
      "content-type": staticMimeTypes[extension] || "application/octet-stream"
    });
    response.end(content);
  } catch (error) {
    if (error.code === "ENOENT") {
      sendJson(response, 404, { error: "Not found" });
      return;
    }

    sendJson(response, 500, { error: error.message });
  }
}

function healthPayload(workbook) {
  return {
    success: true,
    timestamp: new Date().toISOString(),
    health: {
      spreadsheet: "healthy",
      rows: workbook.rows.length,
      months: workbook.months.length,
      resources: workbook.resources.length
    }
  };
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");

  try {
    if (request.method === "GET" && url.pathname === "/api/config") {
      const forceRefresh = url.searchParams.get("forceRefresh") === "1";
      const payload = await getDashboardConfig(forceRefresh);
      sendJson(response, 200, payload);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/config") {
      const body = await readBody(request);
      const nextConfig = await saveConfig(JSON.parse(body || "{}"));
      sendJson(response, 200, { success: true, config: nextConfig });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/dashboard") {
      const body = await readBody(request);
      const filters = JSON.parse(body || "{}");
      const forceRefresh = Boolean(filters.forceRefresh);
      const { workbook } = await getWorkbookContext(forceRefresh);
      const payload = buildDashboardPayload(workbook, filters, { forceRefresh });
      sendJson(response, 200, payload);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/export") {
      const body = await readBody(request);
      const { filters = {}, cardType = "" } = JSON.parse(body || "{}");
      const { workbook } = await getWorkbookContext();
      const dashboardData = buildDashboardPayload(workbook, filters);
      const csv = buildCsvPayload(dashboardData, cardType);
      sendText(response, 200, "text/csv; charset=utf-8", csv, {
        "content-disposition": `attachment; filename="${cardType || "export"}.csv"`
      });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/health") {
      const { workbook } = await getWorkbookContext();
      sendJson(response, 200, healthPayload(workbook));
      return;
    }

    if (request.method === "GET") {
      await serveStatic(response, url.pathname);
      return;
    }

    sendJson(response, 405, { error: "Method not allowed" });
  } catch (error) {
    sendJson(response, 500, {
      error: error.message
    });
  }
});

const isMainModule = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isMainModule) {
  const port = Number.parseInt(process.env.PORT || "3000", 10);
  server.listen(port, "0.0.0.0", () => {
    console.log(`Utilization dashboard running at http://localhost:${port}`);
  });
}

export { buildDashboardPayload, getDashboardConfig, getWorkbookContext, server };
