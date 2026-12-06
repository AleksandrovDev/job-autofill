export type Profile = {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  location?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  country?: string;
  postalCode?: string;
  linkedin?: string;
  github?: string;
  website?: string;
  resume?: string;
  availableDate?: string;
  desiredPay?: string;
  answers?: Record<string, string>;
};

export type FieldInfo = {
  type: string;
  label: string;
  name: string;
  id: string;
  placeholder: string;
  autocomplete: string;
};

const profileFields: Array<{
  key: keyof Omit<Profile, "resume" | "answers">;
  aliases: string[];
}> = [
  { key: "firstName", aliases: ["first name", "given name", "firstname"] },
  { key: "lastName", aliases: ["last name", "family name", "surname", "lastname"] },
  { key: "email", aliases: ["email", "e-mail"] },
  { key: "phone", aliases: ["phone", "mobile", "telephone"] },
  { key: "addressLine2", aliases: ["address line 2", "address 2", "apartment", "suite", "unit"] },
  { key: "addressLine1", aliases: ["address line 1", "address 1", "street address", "address"] },
  { key: "city", aliases: ["city", "town"] },
  { key: "country", aliases: ["country", "nation"] },
  { key: "postalCode", aliases: ["postal code", "postcode", "zip code", "zip"] },
  { key: "location", aliases: ["location", "current location"] },
  { key: "availableDate", aliases: ["date available", "available date", "availability", "start date"] },
  {
    key: "desiredPay",
    aliases: [
      "desired pay",
      "desired salary",
      "desired annual salary",
      "salary expectation",
      "expected salary",
      "compensation",
      "pay rate"
    ]
  },
  { key: "linkedin", aliases: ["linkedin", "linked in, LinkedIn  Profile"] },
  { key: "github", aliases: ["github"] },
  { key: "website", aliases: ["website", "portfolio", "personal site"] }
];

export function normalize(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function matchProfileField(info: FieldInfo, profile: Profile): string | undefined {
  const fieldText = normalize(
    [info.label, info.name, info.id, info.placeholder, info.autocomplete].join(" ")
  );
  const labelText = normalize(info.label);

  if (
    (labelText === "name" || labelText.includes("full name")) &&
    profile.firstName &&
    profile.lastName
  ) {
    return `${profile.firstName} ${profile.lastName}`;
  }

  if (profile.answers) {
    for (const [question, answer] of Object.entries(profile.answers)) {
      const normalizedQuestion = normalize(question);
      if (answer && normalizedQuestion && fieldText.includes(normalizedQuestion)) {
        return answer;
      }
    }
  }

  for (const { key, aliases } of profileFields) {
    if (aliases.some((alias) => fieldText.includes(normalize(alias)))) {
      const value = profile[key];
      if (value) return value;
    }
  }

  return undefined;
}

export function validateProfile(value: unknown): Profile {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The profile must be a JSON object.");
  }

  const source = value as Record<string, unknown>;
  const stringValue = (key: string): string | undefined => {
    const field = source[key];
    if (field !== undefined && typeof field !== "string") {
      throw new Error(`The profile field "${key}" must be a string.`);
    }
    return field;
  };
  const rawAnswers = source.answers;
  let answers: Record<string, string> | undefined;
  if (rawAnswers !== undefined) {
    if (!rawAnswers || typeof rawAnswers !== "object" || Array.isArray(rawAnswers)) {
      throw new Error('The profile field "answers" must be an object of strings.');
    }
    answers = {};
    for (const [question, answer] of Object.entries(rawAnswers)) {
      if (typeof answer !== "string") {
        throw new Error(`The answer for "${question}" must be a string.`);
      }
      answers[question] = answer;
    }
  }

  return {
    firstName: stringValue("firstName"),
    lastName: stringValue("lastName"),
    email: stringValue("email"),
    phone: stringValue("phone"),
    location: stringValue("location"),
    addressLine1: stringValue("addressLine1"),
    addressLine2: stringValue("addressLine2"),
    city: stringValue("city"),
    country: stringValue("country"),
    postalCode: stringValue("postalCode"),
    linkedin: stringValue("linkedin"),
    github: stringValue("github"),
    website: stringValue("website"),
    resume: stringValue("resume"),
    availableDate: stringValue("availableDate"),
    desiredPay: stringValue("desiredPay"),
    answers
  };
}
