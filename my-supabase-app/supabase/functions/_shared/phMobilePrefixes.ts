// FORKFUL: Single source of truth for Philippine mobile prefix validation.
// Used by both the registration UI and the customer-registration Edge Function.
// Prefixes are four digits (09XX); numbers must still be exactly 11 digits.

export const PH_MOBILE_PREFIXES = {
  supported: {
    globeTm: [
      "0905", "0906", "0915", "0916", "0917",
      "0926", "0927",
      "0935", "0936", "0937",
      "0945",
      "0953", "0954", "0955", "0956",
      "0965", "0966", "0967",
      "0975", "0976", "0977", "0978", "0979",
      "0995", "0996", "0997",
    ],
    dito: [
      "0991", "0992", "0993", "0994",
    ],
    // Keep separately assigned non-Smart-group prefixes here when confirmed
    // by NTC/carrier allocation notices. GOMO uses Globe's shared allocations.
    otherNonSmart: [] as string[],
  },
  blocked: {
    smart: [
      "0908", "0909",
      "0911", "0913", "0914",
      "0918", "0919",
      "0920", "0921",
      "0928", "0929",
      "0939",
      "0947", "0948", "0949",
      "0951",
      "0961", "0968", "0969",
      "0970", "0981", "0989",
      "0998", "0999",
    ],
    tnt: [
      "0907", "0910", "0912",
      "0930", "0938",
      "0940", "0946", "0950",
    ],
    sun: [
      "0922", "0923", "0924", "0925",
      "0931", "0932", "0933", "0934",
      "0941", "0942", "0943", "0944",
      "0973",
    ],
  },
} as const;

export type PhilippineMobileValidation =
  | { valid: true; reason: "valid"; network: string }
  | { valid: false; reason: "format" | "unknown_prefix" | "unsupported_network"; network?: string };

const supportedPrefixMap = new Map<string, string>();
for (const prefix of PH_MOBILE_PREFIXES.supported.globeTm) supportedPrefixMap.set(prefix, "Globe/TM/GOMO");
for (const prefix of PH_MOBILE_PREFIXES.supported.dito) supportedPrefixMap.set(prefix, "DITO");
for (const prefix of PH_MOBILE_PREFIXES.supported.otherNonSmart) supportedPrefixMap.set(prefix, "Other supported network");

const blockedPrefixMap = new Map<string, string>();
for (const prefix of PH_MOBILE_PREFIXES.blocked.smart) blockedPrefixMap.set(prefix, "Smart");
for (const prefix of PH_MOBILE_PREFIXES.blocked.tnt) blockedPrefixMap.set(prefix, "TNT");
for (const prefix of PH_MOBILE_PREFIXES.blocked.sun) blockedPrefixMap.set(prefix, "Sun");

export function classifyPhilippineMobilePrefix(prefix: string): PhilippineMobileValidation {
  if (!/^09\d{2}$/.test(prefix)) return { valid: false, reason: "format" };
  const blockedNetwork = blockedPrefixMap.get(prefix);
  if (blockedNetwork) return { valid: false, reason: "unsupported_network", network: blockedNetwork };
  const supportedNetwork = supportedPrefixMap.get(prefix);
  if (supportedNetwork) return { valid: true, reason: "valid", network: supportedNetwork };
  return { valid: false, reason: "unknown_prefix" };
}

export function validatePhilippineMobileNumber(phone: string): PhilippineMobileValidation {
  if (!/^09\d{9}$/.test(phone)) return { valid: false, reason: "format" };
  return classifyPhilippineMobilePrefix(phone.slice(0, 4));
}
