import { prisma } from "@/lib/db";
import { getWhatsAppEnvConfig } from "./config";
import { WhatsAppAutomationSettingsData, WhatsAppProviderType } from "./types";

function getDefaultSettings(): WhatsAppAutomationSettingsData {
  const envCfg = getWhatsAppEnvConfig();
  // Phase 1: automation defaults are OFF. The human-send gate is the real
  // control; these defaults never switch automatic sending on.
  return {
    digestEnabled: false,
    digestSendTime: "22:00",
    teacherReminderEnabled: false,
    teacherReminderMinutes: 30,
    rescheduleAlertEnabled: false,
    cancelAlertEnabled: false,
    doubtConfirmationEnabled: false,
    doubtReminderEnabled: false,
    doubtReminderMinutes: 60,
    provider: envCfg.provider,
    apiKey: envCfg.accessToken,
    apiSecret: envCfg.appSecret,
    phoneNumberId: envCfg.phoneNumberId,
    marketingRatePaise: 80,
    utilityRatePaise: 15,
    gstPercent: 18,
    dailyMessageLimit: 1000,
    perSecondLimit: 10,
  };
}

export async function getWhatsAppSettings(): Promise<WhatsAppAutomationSettingsData> {
  const defaults = getDefaultSettings();
  try {
    const settings = await prisma.whatsAppAutomationSetting.findUnique({
      where: { id: "singleton" },
    });

    if (!settings) {
      return defaults;
    }

    return {
      digestEnabled: settings.digestEnabled,
      digestSendTime: settings.digestSendTime,
      teacherReminderEnabled: settings.teacherReminderEnabled,
      teacherReminderMinutes: settings.teacherReminderMinutes,
      rescheduleAlertEnabled: settings.rescheduleAlertEnabled,
      cancelAlertEnabled: settings.cancelAlertEnabled,
      doubtConfirmationEnabled: settings.doubtConfirmationEnabled,
      doubtReminderEnabled: settings.doubtReminderEnabled,
      doubtReminderMinutes: settings.doubtReminderMinutes,
      provider: (settings.provider as WhatsAppProviderType) || defaults.provider,
      apiKey: settings.apiKey || defaults.apiKey,
      apiSecret: settings.apiSecret || defaults.apiSecret,
      phoneNumberId: settings.phoneNumberId || defaults.phoneNumberId,
      marketingRatePaise: settings.marketingRatePaise ?? defaults.marketingRatePaise,
      utilityRatePaise: settings.utilityRatePaise ?? defaults.utilityRatePaise,
      gstPercent: settings.gstPercent ?? defaults.gstPercent,
      dailyMessageLimit: settings.dailyMessageLimit ?? defaults.dailyMessageLimit,
      perSecondLimit: settings.perSecondLimit ?? defaults.perSecondLimit,
    };
  } catch (error) {
    console.warn("[WHATSAPP_SETTINGS_FETCH_ERROR]", error);
    return defaults;
  }
}

export async function updateWhatsAppSettings(
  data: Partial<WhatsAppAutomationSettingsData>,
  userId: string
): Promise<WhatsAppAutomationSettingsData> {
  const updated = await prisma.whatsAppAutomationSetting.upsert({
    where: { id: "singleton" },
    create: {
      id: "singleton",
      digestEnabled: data.digestEnabled ?? false,
      digestSendTime: data.digestSendTime ?? "22:00",
      teacherReminderEnabled: data.teacherReminderEnabled ?? false,
      teacherReminderMinutes: data.teacherReminderMinutes ?? 30,
      rescheduleAlertEnabled: data.rescheduleAlertEnabled ?? false,
      cancelAlertEnabled: data.cancelAlertEnabled ?? false,
      doubtConfirmationEnabled: data.doubtConfirmationEnabled ?? false,
      doubtReminderEnabled: data.doubtReminderEnabled ?? false,
      doubtReminderMinutes: data.doubtReminderMinutes ?? 60,
      provider: data.provider ?? "INTERAKT",
      apiKey: data.apiKey,
      apiSecret: data.apiSecret,
      phoneNumberId: data.phoneNumberId,
      marketingRatePaise: data.marketingRatePaise ?? 80,
      utilityRatePaise: data.utilityRatePaise ?? 15,
      gstPercent: data.gstPercent ?? 18,
      dailyMessageLimit: data.dailyMessageLimit ?? 1000,
      perSecondLimit: data.perSecondLimit ?? 10,
      updatedById: userId,
    },
    update: {
      ...(data.digestEnabled !== undefined && { digestEnabled: data.digestEnabled }),
      ...(data.digestSendTime !== undefined && { digestSendTime: data.digestSendTime }),
      ...(data.teacherReminderEnabled !== undefined && { teacherReminderEnabled: data.teacherReminderEnabled }),
      ...(data.teacherReminderMinutes !== undefined && { teacherReminderMinutes: data.teacherReminderMinutes }),
      ...(data.rescheduleAlertEnabled !== undefined && { rescheduleAlertEnabled: data.rescheduleAlertEnabled }),
      ...(data.cancelAlertEnabled !== undefined && { cancelAlertEnabled: data.cancelAlertEnabled }),
      ...(data.doubtConfirmationEnabled !== undefined && { doubtConfirmationEnabled: data.doubtConfirmationEnabled }),
      ...(data.doubtReminderEnabled !== undefined && { doubtReminderEnabled: data.doubtReminderEnabled }),
      ...(data.doubtReminderMinutes !== undefined && { doubtReminderMinutes: data.doubtReminderMinutes }),
      ...(data.provider !== undefined && { provider: data.provider }),
      ...(data.apiKey !== undefined && { apiKey: data.apiKey }),
      ...(data.apiSecret !== undefined && { apiSecret: data.apiSecret }),
      ...(data.phoneNumberId ? { phoneNumberId: data.phoneNumberId } : {}),
      ...(data.marketingRatePaise !== undefined && { marketingRatePaise: data.marketingRatePaise }),
      ...(data.utilityRatePaise !== undefined && { utilityRatePaise: data.utilityRatePaise }),
      ...(data.gstPercent !== undefined && { gstPercent: data.gstPercent }),
      ...(data.dailyMessageLimit !== undefined && { dailyMessageLimit: data.dailyMessageLimit }),
      ...(data.perSecondLimit !== undefined && { perSecondLimit: data.perSecondLimit }),
      updatedById: userId,
    },
  });

  return {
    digestEnabled: updated.digestEnabled,
    digestSendTime: updated.digestSendTime,
    teacherReminderEnabled: updated.teacherReminderEnabled,
    teacherReminderMinutes: updated.teacherReminderMinutes,
    rescheduleAlertEnabled: updated.rescheduleAlertEnabled,
    cancelAlertEnabled: updated.cancelAlertEnabled,
    doubtConfirmationEnabled: updated.doubtConfirmationEnabled,
    doubtReminderEnabled: updated.doubtReminderEnabled,
    doubtReminderMinutes: updated.doubtReminderMinutes,
    provider: (updated.provider as WhatsAppProviderType) || "INTERAKT",
    apiKey: updated.apiKey,
    apiSecret: updated.apiSecret,
    phoneNumberId: updated.phoneNumberId,
    marketingRatePaise: updated.marketingRatePaise,
    utilityRatePaise: updated.utilityRatePaise,
    gstPercent: updated.gstPercent,
    dailyMessageLimit: updated.dailyMessageLimit,
    perSecondLimit: updated.perSecondLimit,
  };
}
