/**
 * Centralized public-facing contact configuration for Atomic Pathshala.
 *
 * Only these approved email addresses, phone number, and WhatsApp link should
 * be exposed in public website pages, student/parent portal support UI,
 * legal pages, and SEO metadata.
 */
export const GENERAL_EMAIL = "info@atomicpathshala.in" as const;
export const SUPPORT_EMAIL = "support@atomicpathshala.in" as const;
export const CONTACT_PHONE = "+91 76685 43654" as const;
export const CONTACT_PHONE_LINK = "tel:+917668543654" as const;
export const WHATSAPP_LINK = "https://wa.me/917668543654" as const;

export const PUBLIC_CONTACT_EMAILS = {
  /** General, admissions, course info, partnerships, faculty & institutional enquiries */
  general: GENERAL_EMAIL,
  /** Student support, login/account, payments, live/recorded classes, DPP/tests & technical issues */
  support: SUPPORT_EMAIL,
} as const;

export function buildMailtoHref(email: string, subject?: string): string {
  if (!subject) return `mailto:${email}`;
  return `mailto:${email}?subject=${encodeURIComponent(subject)}`;
}

export function buildWhatsAppHref(text?: string): string {
  if (!text) return WHATSAPP_LINK;
  return `${WHATSAPP_LINK}?text=${encodeURIComponent(text)}`;
}

export const CONTACT_LINKS = {
  general: buildMailtoHref(GENERAL_EMAIL, "General Enquiry"),
  admissions: buildMailtoHref(GENERAL_EMAIL, "Admission Enquiry"),
  support: buildMailtoHref(SUPPORT_EMAIL, "Student Support Request"),
  payment: buildMailtoHref(SUPPORT_EMAIL, "Payment Assistance"),
  technical: buildMailtoHref(SUPPORT_EMAIL, "Technical Issue"),
  refund: buildMailtoHref(SUPPORT_EMAIL, "Refund & Course Access Support"),
  grievance: buildMailtoHref(SUPPORT_EMAIL, "Grievance Redressal"),
  phone: CONTACT_PHONE_LINK,
  whatsapp: WHATSAPP_LINK,
} as const;
