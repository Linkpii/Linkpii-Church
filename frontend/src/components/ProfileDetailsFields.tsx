// The optional "Additional details" block used when adding or editing a
// person (member or visitor): gender, marital status, job status, department,
// residential address, emergency contact and number of children. Uncontrolled
// inputs, so a parent just reads them from the form's FormData.

export type ProfileDetails = {
  gender?: string | null;
  maritalStatus?: string | null;
  jobStatus?: string | null;
  department?: string | null;
  address?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  numberOfChildren?: number | null;
};

export const MARITAL_LABELS: Record<string, string> = {
  single: "Single",
  married: "Married",
  divorced: "Divorced",
  widowed: "Widowed",
  separated: "Separated",
};

export const JOB_LABELS: Record<string, string> = {
  employed: "Employed",
  unemployed: "Unemployed",
  self_employed: "Self-employed",
  student: "Student",
};

const PROFILE_FIELDS = [
  "gender",
  "maritalStatus",
  "jobStatus",
  "department",
  "address",
  "emergencyContactName",
  "emergencyContactPhone",
  "numberOfChildren",
] as const;

// Pulls the eight detail fields out of a submitted form (empty string = not set).
export function readProfileDetails(form: FormData): Record<(typeof PROFILE_FIELDS)[number], string> {
  const out = {} as Record<(typeof PROFILE_FIELDS)[number], string>;
  for (const key of PROFILE_FIELDS) out[key] = String(form.get(key) || "");
  return out;
}

// Short lines describing what we know about a person, for list rows.
export function describeProfile(p: ProfileDetails): { traits: string; extras: string[] } {
  const traits = [
    p.gender,
    p.department,
    p.maritalStatus ? MARITAL_LABELS[p.maritalStatus] || p.maritalStatus : null,
    p.jobStatus ? JOB_LABELS[p.jobStatus] || p.jobStatus : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const extras: string[] = [];
  if (p.address) extras.push(`Address: ${p.address}`);
  if (p.emergencyContactName || p.emergencyContactPhone) {
    extras.push(
      `Emergency contact: ${[p.emergencyContactName, p.emergencyContactPhone].filter(Boolean).join(" — ")}`
    );
  }
  if (p.numberOfChildren !== null && p.numberOfChildren !== undefined) {
    extras.push(p.numberOfChildren === 1 ? "1 child" : `${p.numberOfChildren} children`);
  }
  return { traits, extras };
}

export default function ProfileDetailsFields({
  defaults,
  open = false,
  compact = false,
}: {
  defaults?: ProfileDetails;
  open?: boolean;
  // One column, for narrow cards (e.g. the check-in panel).
  compact?: boolean;
}) {
  const d = defaults || {};
  return (
    <details className="rounded-lg border border-border" open={open}>
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-muted hover:text-foreground">
        Additional details (optional)
      </summary>
      <div className={`p-3 pt-1 grid gap-3 ${compact ? "" : "sm:grid-cols-2"}`}>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-foreground">Gender</label>
          <select name="gender" className="input" defaultValue={d.gender || ""}>
            <option value="">Not specified</option>
            <option value="Male">Male</option>
            <option value="Female">Female</option>
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-foreground">Marital status</label>
          <select name="maritalStatus" className="input" defaultValue={d.maritalStatus || ""}>
            <option value="">Not specified</option>
            {Object.entries(MARITAL_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-foreground">Job status</label>
          <select name="jobStatus" className="input" defaultValue={d.jobStatus || ""}>
            <option value="">Not specified</option>
            {Object.entries(JOB_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-foreground">Department</label>
          <select name="department" className="input" defaultValue={d.department || ""}>
            <option value="">Not specified</option>
            {["Youth", "Children", "Men", "Leader", "Women"].map((dep) => (
              <option key={dep} value={dep}>
                {dep}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-foreground">Where do you stay?</label>
          <input name="address" className="input" placeholder="e.g. East Legon" defaultValue={d.address || ""} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-foreground">Emergency contact name</label>
          <input
            name="emergencyContactName"
            className="input"
            placeholder="e.g. Efua Boateng"
            defaultValue={d.emergencyContactName || ""}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-foreground">Emergency contact phone</label>
          <input
            name="emergencyContactPhone"
            className="input"
            placeholder="024 000 0000"
            defaultValue={d.emergencyContactPhone || ""}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-foreground">Number of children</label>
          <input
            name="numberOfChildren"
            type="number"
            min="0"
            className="input"
            placeholder="e.g. 2"
            defaultValue={d.numberOfChildren ?? ""}
          />
        </div>
      </div>
    </details>
  );
}
