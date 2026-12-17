// The optional profile details a church can keep about a person: gender,
// marital status, job status, department, emergency contact, where they stay
// and how many children they have. Shared by Members and Visitors so both
// forms accept exactly the same things.
const GENDERS = ["Male", "Female"];
const MARITAL_STATUSES = ["single", "married", "divorced", "widowed", "separated"];
const JOB_STATUSES = ["employed", "unemployed", "self_employed", "student"];
const DEPARTMENTS = ["Youth", "Children", "Men", "Leader", "Women"];

const PROFILE_KEYS = [
  "gender",
  "maritalStatus",
  "jobStatus",
  "department",
  "emergencyContactName",
  "emergencyContactPhone",
  "address",
  "numberOfChildren",
];

// Optional value that, when given, must be one of the allowed ones.
function pickEnum(value, allowed, label, errors) {
  if (value === undefined || value === null || value === "") return null;
  if (!allowed.includes(value)) {
    errors.push(`${label} must be one of: ${allowed.join(", ")}.`);
    return null;
  }
  return value;
}

// Reads the profile fields from a request body, validating them.
// Returns [fields, errors]; the caller checks errors.length.
function readOptionalFields(body) {
  const errors = [];
  const fields = {
    gender: pickEnum(body?.gender, GENDERS, "Gender", errors),
    maritalStatus: pickEnum(body?.maritalStatus, MARITAL_STATUSES, "Marital status", errors),
    jobStatus: pickEnum(body?.jobStatus, JOB_STATUSES, "Job status", errors),
    department: pickEnum(body?.department, DEPARTMENTS, "Department", errors),
    emergencyContactName: String(body?.emergencyContactName || "").trim() || null,
    emergencyContactPhone: String(body?.emergencyContactPhone || "").trim() || null,
    address: String(body?.address || "").trim() || null,
    numberOfChildren:
      body?.numberOfChildren === undefined || body?.numberOfChildren === null || body?.numberOfChildren === ""
        ? null
        : Number(body.numberOfChildren),
  };
  if (fields.numberOfChildren !== null && (!Number.isFinite(fields.numberOfChildren) || fields.numberOfChildren < 0)) {
    errors.push("Number of children must be zero or more.");
    fields.numberOfChildren = null;
  }
  return [fields, errors];
}

module.exports = { GENDERS, MARITAL_STATUSES, JOB_STATUSES, DEPARTMENTS, PROFILE_KEYS, pickEnum, readOptionalFields };
