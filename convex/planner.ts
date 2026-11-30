import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  vBlock,
  vCalendarEvent,
  vSettingsPatch,
  vTag,
  type Block,
  type CalendarEvent,
} from "./validators";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const DEFAULT_SETTINGS = {
  theme: "light",
  darkVariant: "default",
  hoursStart: 6,
  hoursEnd: 22,
  muted: false,
  quoteCategories: ["stoic"],
  tags: [] as Array<{ id: string; name: string; colorIndex: number }>,
};

async function requireAuthUserId(
  ctx: QueryCtx | MutationCtx,
): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) {
    throw new ConvexError("Unauthenticated");
  }
  return userId;
}

function assertValidDateKey(date: string): void {
  if (!DATE_RE.test(date)) {
    throw new ConvexError(`Invalid date format "${date}". Expected YYYY-MM-DD.`);
  }
}

function sanitizeBlocks(blocks: Block[], defaultUpdatedAt = Date.now()): Block[] {
  const cleaned: Block[] = [];
  for (const block of blocks) {
    const startMin = Math.max(0, Math.min(1440, Math.round(block.startMin)));
    const endMin = Math.max(0, Math.min(1440, Math.round(block.endMin)));
    if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) {
      continue;
    }
    cleaned.push({
      id: block.id,
      title: block.title,
      startMin,
      endMin,
      colorIndex: Number.isFinite(block.colorIndex) ? Math.floor(block.colorIndex) : 0,
      tagId: block.tagId ?? null,
      updatedAt: Number.isFinite(block.updatedAt) ? block.updatedAt : defaultUpdatedAt,
    });
  }
  return cleaned;
}

function normalizeHours(start: number, end: number): { hoursStart: number; hoursEnd: number } {
  const hoursStart = Number.isFinite(start)
    ? Math.max(0, Math.min(23, Math.floor(start)))
    : DEFAULT_SETTINGS.hoursStart;
  const rawEnd = Number.isFinite(end)
    ? Math.max(1, Math.min(24, Math.floor(end)))
    : DEFAULT_SETTINGS.hoursEnd;
  const hoursEnd = rawEnd > hoursStart ? rawEnd : Math.min(24, hoursStart + 1);
  return { hoursStart, hoursEnd };
}

export const getViewer = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      id: v.id("users"),
      email: v.union(v.string(), v.null()),
      name: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      return null;
    }
    const user = await ctx.db.get(userId);
    if (!user) {
      return null;
    }
    return {
      id: user._id,
      email: user.email ?? null,
      name: user.name ?? null,
    };
  },
});

export const getPlannerState = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      settings: v.union(
        v.null(),
        v.object({
          theme: v.string(),
          darkVariant: v.string(),
          hoursStart: v.number(),
          hoursEnd: v.number(),
          muted: v.boolean(),
          quoteCategories: v.array(v.string()),
          tags: v.array(vTag),
          updatedAt: v.number(),
        }),
      ),
      blocksByDate: v.record(v.string(), v.array(vBlock)),
      notesByColumn: v.record(v.string(), v.string()),
      calendarDays: v.record(
        v.string(),
        v.object({
          frozen: v.boolean(),
          events: v.array(vCalendarEvent),
          syncedAt: v.number(),
        }),
      ),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      return null;
    }

    const [settingsDoc, dayBlockDocs, noteDocs, calendarDayDocs] =
      await Promise.all([
        ctx.db
          .query("userSettings")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .unique(),
        ctx.db
          .query("dayBlocks")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect(),
        ctx.db
          .query("userNotes")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect(),
        ctx.db
          .query("calendarDays")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect(),
      ]);

    const blocksByDate: Record<string, Block[]> = {};
    for (const doc of dayBlockDocs) {
      blocksByDate[doc.date] = doc.blocks;
    }

    const notesByColumn: Record<string, string> = {};
    for (const doc of noteDocs) {
      notesByColumn[doc.columnKey] = doc.html;
    }

    const calendarDays: Record<
      string,
      { frozen: boolean; events: CalendarEvent[]; syncedAt: number }
    > = {};
    for (const doc of calendarDayDocs) {
      calendarDays[doc.date] = {
        frozen: doc.frozen,
        events: doc.events,
        syncedAt: doc.syncedAt,
      };
    }

    return {
      settings: settingsDoc
        ? {
            theme: settingsDoc.theme,
            darkVariant: settingsDoc.darkVariant,
            hoursStart: settingsDoc.hoursStart,
            hoursEnd: settingsDoc.hoursEnd,
            muted: settingsDoc.muted,
            quoteCategories: settingsDoc.quoteCategories,
            tags: settingsDoc.tags,
            updatedAt: settingsDoc.updatedAt,
          }
        : null,
      blocksByDate,
      notesByColumn,
      calendarDays,
    };
  },
});

export const upsertDayBlocks = mutation({
  args: {
    date: v.string(),
    blocks: v.array(vBlock),
  },
  returns: v.object({
    date: v.string(),
    updatedAt: v.number(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    assertValidDateKey(args.date);

    const now = Date.now();
    const cleaned = sanitizeBlocks(args.blocks);
    const existing = await ctx.db
      .query("dayBlocks")
      .withIndex("by_user_date", (q) =>
        q.eq("userId", userId).eq("date", args.date),
      )
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, {
        blocks: cleaned,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("dayBlocks", {
        userId,
        date: args.date,
        blocks: cleaned,
        updatedAt: now,
      });
    }

    return { date: args.date, updatedAt: now };
  },
});

/**
 * Atomically creates or updates a single block on a given date so concurrent
 * edits to different blocks on two devices never overwrite each other.
 */
export const upsertBlock = mutation({
  args: {
    date: v.string(),
    block: vBlock,
  },
  returns: v.object({
    date: v.string(),
    blockId: v.string(),
    updatedAt: v.number(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    assertValidDateKey(args.date);

    const cleaned = sanitizeBlocks([args.block]);
    if (cleaned.length === 0) {
      throw new ConvexError("Invalid block time range.");
    }
    const nextBlock = cleaned[0];
    const now = Date.now();

    const existing = await ctx.db
      .query("dayBlocks")
      .withIndex("by_user_date", (q) =>
        q.eq("userId", userId).eq("date", args.date),
      )
      .unique();

    if (existing) {
      const idx = existing.blocks.findIndex((b) => b.id === nextBlock.id);
      const nextBlocks =
        idx >= 0
          ? existing.blocks.map((b, i) => (i === idx ? nextBlock : b))
          : [...existing.blocks, nextBlock];
      await ctx.db.patch(existing._id, {
        blocks: nextBlocks,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("dayBlocks", {
        userId,
        date: args.date,
        blocks: [nextBlock],
        updatedAt: now,
      });
    }

    return { date: args.date, blockId: nextBlock.id, updatedAt: now };
  },
});

/**
 * Atomically deletes a single block by ID on a given date without clobbering
 * other blocks added concurrently on another device.
 */
export const deleteBlock = mutation({
  args: {
    date: v.string(),
    blockId: v.string(),
  },
  returns: v.object({
    date: v.string(),
    deleted: v.boolean(),
    updatedAt: v.number(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    assertValidDateKey(args.date);

    const now = Date.now();
    const existing = await ctx.db
      .query("dayBlocks")
      .withIndex("by_user_date", (q) =>
        q.eq("userId", userId).eq("date", args.date),
      )
      .unique();

    if (!existing) {
      return { date: args.date, deleted: false, updatedAt: now };
    }

    const nextBlocks = existing.blocks.filter((b) => b.id !== args.blockId);
    if (nextBlocks.length === existing.blocks.length) {
      return { date: args.date, deleted: false, updatedAt: now };
    }

    await ctx.db.patch(existing._id, {
      blocks: nextBlocks,
      updatedAt: now,
    });
    return { date: args.date, deleted: true, updatedAt: now };
  },
});

export const upsertNoteColumn = mutation({
  args: {
    columnKey: v.string(),
    html: v.string(),
  },
  returns: v.object({
    columnKey: v.string(),
    updatedAt: v.number(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    const columnKey = args.columnKey.trim();
    if (!columnKey || columnKey.length > 64) {
      throw new ConvexError("Invalid note column key.");
    }

    const now = Date.now();
    const existing = await ctx.db
      .query("userNotes")
      .withIndex("by_user_column", (q) =>
        q.eq("userId", userId).eq("columnKey", columnKey),
      )
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, {
        html: args.html,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("userNotes", {
        userId,
        columnKey,
        html: args.html,
        updatedAt: now,
      });
    }

    return { columnKey, updatedAt: now };
  },
});

export const upsertSettings = mutation({
  args: vSettingsPatch,
  returns: v.object({
    updatedAt: v.number(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    const now = Date.now();

    const existing = await ctx.db
      .query("userSettings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    const base = existing ?? DEFAULT_SETTINGS;
    const { hoursStart, hoursEnd } = normalizeHours(
      args.hoursStart ?? base.hoursStart,
      args.hoursEnd ?? base.hoursEnd,
    );

    const nextDoc = {
      theme: args.theme ?? base.theme,
      darkVariant: args.darkVariant ?? base.darkVariant,
      hoursStart,
      hoursEnd,
      muted: args.muted ?? base.muted,
      quoteCategories: args.quoteCategories ?? base.quoteCategories,
      tags: args.tags ?? base.tags,
      updatedAt: now,
    };

    if (existing) {
      await ctx.db.patch(existing._id, nextDoc);
    } else {
      await ctx.db.insert("userSettings", {
        userId,
        ...nextDoc,
      });
    }

    return { updatedAt: now };
  },
});

export const deleteTagEverywhere = mutation({
  args: {
    tagId: v.string(),
  },
  returns: v.object({
    removedFromSettings: v.boolean(),
    updatedDaysCount: v.number(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    const now = Date.now();

    const settings = await ctx.db
      .query("userSettings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    let snapshotColorIndex: number | null = null;
    let removedFromSettings = false;

    if (settings) {
      const targetTag = settings.tags.find((t) => t.id === args.tagId);
      if (targetTag) {
        snapshotColorIndex = targetTag.colorIndex;
        removedFromSettings = true;
        await ctx.db.patch(settings._id, {
          tags: settings.tags.filter((t) => t.id !== args.tagId),
          updatedAt: now,
        });
      }
    }

    const allDayBlocks = await ctx.db
      .query("dayBlocks")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    let updatedDaysCount = 0;
    for (const dayDoc of allDayBlocks) {
      let changed = false;
      const nextBlocks = dayDoc.blocks.map((block) => {
        if (block.tagId !== args.tagId) return block;
        changed = true;
        return {
          ...block,
          tagId: null,
          colorIndex:
            snapshotColorIndex !== null ? snapshotColorIndex : block.colorIndex,
          updatedAt: now,
        };
      });

      if (changed) {
        await ctx.db.patch(dayDoc._id, {
          blocks: nextBlocks,
          updatedAt: now,
        });
        updatedDaysCount += 1;
      }
    }

    return { removedFromSettings, updatedDaysCount };
  },
});

/**
 * Safe one-time migration when a user logs into a brand-new or partially empty
 * cloud account: inserts only settings, dates, and note columns that do not
 * already exist in Convex. Never overwrites existing cloud data.
 */
export const importLocalSnapshot = mutation({
  args: {
    settings: v.optional(v.object(vSettingsPatch)),
    blocksByDate: v.optional(v.record(v.string(), v.array(vBlock))),
    notesByColumn: v.optional(v.record(v.string(), v.string())),
  },
  returns: v.object({
    importedSettings: v.boolean(),
    importedDatesCount: v.number(),
    importedNotesCount: v.number(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    const now = Date.now();

    let importedSettings = false;
    let importedDatesCount = 0;
    let importedNotesCount = 0;

    if (args.settings) {
      const existingSettings = await ctx.db
        .query("userSettings")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      if (!existingSettings) {
        const { hoursStart, hoursEnd } = normalizeHours(
          args.settings.hoursStart ?? DEFAULT_SETTINGS.hoursStart,
          args.settings.hoursEnd ?? DEFAULT_SETTINGS.hoursEnd,
        );
        await ctx.db.insert("userSettings", {
          userId,
          theme: args.settings.theme ?? DEFAULT_SETTINGS.theme,
          darkVariant: args.settings.darkVariant ?? DEFAULT_SETTINGS.darkVariant,
          hoursStart,
          hoursEnd,
          muted: args.settings.muted ?? DEFAULT_SETTINGS.muted,
          quoteCategories:
            args.settings.quoteCategories ?? DEFAULT_SETTINGS.quoteCategories,
          tags: args.settings.tags ?? DEFAULT_SETTINGS.tags,
          updatedAt: now,
        });
        importedSettings = true;
      } else if (args.settings.tags && args.settings.tags.length > 0) {
        const existingTagIds = new Set(existingSettings.tags.map((t) => t.id));
        const newTags = args.settings.tags.filter((t) => !existingTagIds.has(t.id));
        if (newTags.length > 0) {
          await ctx.db.patch(existingSettings._id, {
            tags: [...existingSettings.tags, ...newTags],
            updatedAt: now,
          });
          importedSettings = true;
        }
      }
    }

    if (args.blocksByDate) {
      for (const [date, blocks] of Object.entries(args.blocksByDate)) {
        if (!DATE_RE.test(date)) continue;
        // Default missing/legacy timestamps to 0 during import so legacy blocks
        // never overwrite newer cloud edits via last-write-wins.
        const cleaned = sanitizeBlocks(blocks, 0);
        if (cleaned.length === 0) continue;

        const existingDay = await ctx.db
          .query("dayBlocks")
          .withIndex("by_user_date", (q) =>
            q.eq("userId", userId).eq("date", date),
          )
          .unique();
        if (!existingDay) {
          await ctx.db.insert("dayBlocks", {
            userId,
            date,
            blocks: cleaned,
            updatedAt: now,
          });
          importedDatesCount += 1;
        } else {
          // Merge offline/other-device blocks by ID: add missing IDs and take
          // newer offline edits on matching IDs (last-write-wins by updatedAt).
          const existingById = new Map(existingDay.blocks.map((b) => [b.id, b]));
          let changed = false;
          const merged = existingDay.blocks.map((cloudBlock) => {
            const localMatch = cleaned.find((b) => b.id === cloudBlock.id);
            if (localMatch && localMatch.updatedAt > cloudBlock.updatedAt) {
              changed = true;
              return localMatch;
            }
            return cloudBlock;
          });
          for (const localBlock of cleaned) {
            if (!existingById.has(localBlock.id)) {
              merged.push(localBlock);
              changed = true;
            }
          }
          if (changed) {
            await ctx.db.patch(existingDay._id, {
              blocks: merged,
              updatedAt: now,
            });
            importedDatesCount += 1;
          }
        }
      }
    }

    if (args.notesByColumn) {
      for (const [rawKey, html] of Object.entries(args.notesByColumn)) {
        const columnKey = rawKey.trim();
        if (!columnKey || columnKey.length > 64) continue;
        if (!html || html.trim() === "") continue;

        const existingNote = await ctx.db
          .query("userNotes")
          .withIndex("by_user_column", (q) =>
            q.eq("userId", userId).eq("columnKey", columnKey),
          )
          .unique();
        if (!existingNote) {
          await ctx.db.insert("userNotes", {
            userId,
            columnKey,
            html,
            updatedAt: now,
          });
          importedNotesCount += 1;
        } else if (!existingNote.html.trim()) {
          await ctx.db.patch(existingNote._id, {
            html,
            updatedAt: now,
          });
          importedNotesCount += 1;
        }
      }
    }

    return {
      importedSettings,
      importedDatesCount,
      importedNotesCount,
    };
  },
});
