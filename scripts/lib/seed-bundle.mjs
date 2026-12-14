/**
 * Shared definition of the "initial setup" seed bundle: the master and
 * configuration data a fresh KOOKA production database starts from. No guest,
 * booking, stay, payment or audit data is ever part of it.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** Copied row-for-row (ids preserved). Order is only cosmetic. */
export const SEED_TABLES = [
  "properties",
  "users",
  "auth_accounts",
  "employee_profiles",
  "property_setting_sets",
  "property_setting_versions",
  "policy_sets",
  "policy_versions",
  "tax_profiles",
  "tax_profile_versions",
  "payment_instruction_sets",
  "payment_instruction_versions",
  "exchange_rate_snapshots",
  "document_profiles",
  "document_profile_versions",
  "document_sequences",
  "amenities",
  "amenity_translations",
  "room_types",
  "room_type_versions",
  "room_type_amenities",
  "room_units",
  "room_unit_type_periods",
  "room_unit_states",
  "room_unit_amenity_overrides",
  "resource_pools",
  "rate_plans",
  "rate_plan_versions",
  "rate_rules",
  "rate_rule_dates",
  "content_pages",
  "content_page_versions",
  "content_sections",
  "content_translations",
  "media_assets",
  "media_usages",
  "menu_categories",
  "menu_items",
  "menu_item_versions",
  "notification_templates",
  "notification_template_versions",
  "damage_catalog_items",
  "damage_catalog_versions",
  "attendance_locations",
  "shift_templates",
];

/** Row filters applied when exporting (SQL WHERE fragments). */
export const SEED_FILTERS = {
  // Only password logins; OAuth tokens and sessions never travel.
  auth_accounts: "provider_id = 'credential'",
  // An archived photo whose file was already removed has nothing to carry.
  media_assets:
    "file_id IN (SELECT id FROM stored_files WHERE purged_at IS NULL AND scan_status = 'CLEAN')",
  media_usages: `media_asset_id IN (SELECT id FROM media_assets WHERE file_id IN
    (SELECT id FROM stored_files WHERE purged_at IS NULL AND scan_status = 'CLEAN'))`,
};

/**
 * Roles and permissions are created by migrations with their own ids, so
 * they are matched by code instead of copied.
 */
export const RBAC_EXPORT_SQL = {
  roles: `SELECT code, name, description, system_role, status FROM roles`,
  rolePermissions: `
    SELECT r.code AS role_code, p.code AS permission_code
    FROM role_permissions rp
    JOIN roles r ON r.id = rp.role_id
    JOIN permissions p ON p.id = rp.permission_id`,
  userRoles: `
    SELECT ur.user_id, r.code AS role_code, ur.property_id, ur.effective_from,
           ur.effective_to, ur.granted_by_user_id
    FROM user_roles ur JOIN roles r ON r.id = ur.role_id
    WHERE ur.effective_to IS NULL OR ur.effective_to > now()`,
};

const CIPHER_VERSION = "v1";

function encryptionKey(encoded, label) {
  if (!encoded) throw new Error(`${label} DATA_ENCRYPTION_KEY is not set`);
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32)
    throw new Error(`${label} DATA_ENCRYPTION_KEY must decode to 32 bytes`);
  return key;
}

export function decryptValue(envelope, encodedKey) {
  const [version, iv, tag, body] = String(envelope).split(".");
  if (version !== CIPHER_VERSION || !iv || !tag || !body)
    throw new Error("Unsupported encrypted-value envelope");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(encodedKey, "Source"),
    Buffer.from(iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(body, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

export function encryptValue(plaintext, encodedKey) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    encryptionKey(encodedKey, "Target"),
    iv,
  );
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [CIPHER_VERSION, iv, cipher.getAuthTag(), body]
    .map((part) => (typeof part === "string" ? part : part.toString("base64")))
    .join(".");
}

export function isCiphertextColumn(column) {
  return column.endsWith("_ciphertext");
}

export function isFileColumn(column) {
  return column === "file_id" || column.endsWith("_file_id");
}
