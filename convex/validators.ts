import { v, type Infer } from "convex/values";

export const vTag = v.object({
  id: v.string(),
  name: v.string(),
  colorIndex: v.number(),
});

export type Tag = Infer<typeof vTag>;

export const vBlock = v.object({
  id: v.string(),
  title: v.string(),
  startMin: v.number(),
  endMin: v.number(),
  colorIndex: v.number(),
  tagId: v.union(v.string(), v.null()),
  updatedAt: v.number(),
});

export type Block = Infer<typeof vBlock>;

export const vCalendarInfo = v.object({
  id: v.string(),
  summary: v.string(),
  backgroundColor: v.optional(v.string()),
  primary: v.boolean(),
});

export type CalendarInfo = Infer<typeof vCalendarInfo>;

export const vGoogleAccountStatus = v.union(
  v.literal("connected"),
  v.literal("reconnect_required"),
);

export type GoogleAccountStatus = Infer<typeof vGoogleAccountStatus>;

export const vCalendarEvent = v.object({
  key: v.string(),
  googleEventId: v.string(),
  accountId: v.string(),
  accountEmail: v.string(),
  calendarId: v.string(),
  calendarName: v.string(),
  calendarColor: v.string(),
  title: v.string(),
  startMin: v.number(),
  endMin: v.number(),
  meetingLink: v.union(v.string(), v.null()),
});

export type CalendarEvent = Infer<typeof vCalendarEvent>;

export const vSettingsPatch = {
  theme: v.optional(v.string()),
  darkVariant: v.optional(v.string()),
  hoursStart: v.optional(v.number()),
  hoursEnd: v.optional(v.number()),
  muted: v.optional(v.boolean()),
  quoteCategories: v.optional(v.array(v.string())),
  tags: v.optional(v.array(vTag)),
};
