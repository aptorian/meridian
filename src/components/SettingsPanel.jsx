import { useState } from "react";
import { isElectron, userPlatform } from "../constants/storage";
import { isSafeHttpUrl } from "../utils/sanitize";

function openUrl(url) {
  if (!isSafeHttpUrl(url)) return;
  if (isElectron && window.electronAPI?.openExternal) {
    window.electronAPI.openExternal(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export default function SettingsPanel({
  open,
  onClose,
  theme,
  t,
  darkVariant,
  onSetDarkVariant,
  hoursStart,
  hoursEnd,
  onChangeHours,
  tags,
  activeColors,
  onAddTag,
  onChangeTagColor,
  onDeleteTag,
  countBlocksWithTag,
  quoteCategories,
  onToggleQuoteCategory,
  // Auth & Cloud sync
  backendConfigured,
  user,
  authError,
  onSignIn,
  onSignOut,
  syncStatus,
  // Multi-account Google Calendar
  googleAccounts = [],
  calendarSyncStatus = null,
  calendarError = null,
  onConnectGoogleAccount,
  onToggleCalendarSelection,
  onRefreshCalendars,
  onDisconnectGoogleAccount,
}) {
  const [showMacHelp, setShowMacHelp] = useState(false);

  return (
    <>
      <div
        onClick={onClose}
        style={{
          position: "fixed",
          inset: 0,
          background: "rgba(0,0,0,0.3)",
          zIndex: 100,
          opacity: open ? 1 : 0,
          pointerEvents: open ? "auto" : "none",
          transition: "opacity 0.3s ease",
        }}
      />
      <div
        style={{
          position: "fixed",
          top: 0,
          right: 0,
          bottom: 0,
          width: "340px",
          maxWidth: "90vw",
          background: t.bgLocked,
          borderLeft: t.timelineBorder,
          zIndex: 101,
          padding: "24px",
          overflowY: "auto",
          fontFamily: "'DM Sans', sans-serif",
          display: "flex",
          flexDirection: "column",
          gap: "24px",
          transition: "background 0.5s ease, transform 0.3s ease",
          transform: open ? "translateX(0)" : "translateX(100%)",
        }}
      >
        {open && (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ color: t.noteText, fontSize: "16px", fontWeight: 500 }}>Settings</div>
              <div
                onClick={onClose}
                style={{
                  width: 28,
                  height: 28,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: "50%",
                  fontSize: "18px",
                  color: t.toggleIcon,
                  transition: "background 0.2s",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = t.toggleHoverBg;
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "transparent";
                }}
              >
                ×
              </div>
            </div>

            {/* Day Range */}
            <div>
              <div style={{ color: t.noteText, fontSize: "13px", fontWeight: 500, marginBottom: "12px" }}>
                Day Range
              </div>
              <div style={{ display: "flex", gap: "12px", alignItems: "center" }}>
                <div style={{ flex: 1 }}>
                  <div style={{ color: t.quoteMuted, fontSize: "11px", marginBottom: "4px" }}>Start</div>
                  <select
                    value={hoursStart}
                    onChange={(e) => onChangeHours(parseInt(e.target.value, 10), hoursEnd)}
                    style={{
                      width: "100%",
                      padding: "6px 8px",
                      borderRadius: "6px",
                      border: t.timelineBorder,
                      background: t.bgLocked,
                      color: t.noteText,
                      colorScheme: theme === "dark" ? "dark" : "light",
                      fontSize: "13px",
                      fontFamily: "'DM Sans', sans-serif",
                      outline: "none",
                      cursor: "pointer",
                    }}
                  >
                    {Array.from({ length: 24 }, (_, i) => (
                      <option key={i} value={i} disabled={i >= hoursEnd} style={{ background: t.bgLocked, color: t.noteText }}>
                        {i === 0 ? "12am" : i < 12 ? `${i}am` : i === 12 ? "12pm" : `${i - 12}pm`}
                      </option>
                    ))}
                  </select>
                </div>
                <div style={{ color: t.quoteMuted, fontSize: "13px", marginTop: "16px" }}>to</div>
                <div style={{ flex: 1 }}>
                  <div style={{ color: t.quoteMuted, fontSize: "11px", marginBottom: "4px" }}>End</div>
                  <select
                    value={hoursEnd}
                    onChange={(e) => onChangeHours(hoursStart, parseInt(e.target.value, 10))}
                    style={{
                      width: "100%",
                      padding: "6px 8px",
                      borderRadius: "6px",
                      border: t.timelineBorder,
                      background: t.bgLocked,
                      color: t.noteText,
                      colorScheme: theme === "dark" ? "dark" : "light",
                      fontSize: "13px",
                      fontFamily: "'DM Sans', sans-serif",
                      outline: "none",
                      cursor: "pointer",
                    }}
                  >
                    {Array.from({ length: 24 }, (_, i) => i + 1).map((h) => (
                      <option key={h} value={h} disabled={h <= hoursStart} style={{ background: t.bgLocked, color: t.noteText }}>
                        {h === 24 ? "12am" : h < 12 ? `${h}am` : h === 12 ? "12pm" : `${h - 12}pm`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Tags */}
            <div>
              <div style={{ color: t.noteText, fontSize: "13px", fontWeight: 500, marginBottom: "12px" }}>Tags</div>
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {tags.map((tg) => (
                  <div key={tg.id} style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <div style={{ display: "flex", gap: "3px", flexShrink: 0 }}>
                      {activeColors.map((c, ci) => (
                        <div
                          key={ci}
                          onClick={() => onChangeTagColor(tg.id, ci)}
                          style={{
                            width: tg.colorIndex === ci ? "14px" : "10px",
                            height: tg.colorIndex === ci ? "14px" : "10px",
                            borderRadius: "50%",
                            background: theme === "light" ? c.lightBg : c.bg,
                            border: tg.colorIndex === ci ? `2px solid ${t.noteText}` : "1px solid transparent",
                            cursor: "pointer",
                            transition: "all 0.15s ease",
                          }}
                        />
                      ))}
                    </div>
                    <div style={{ flex: 1, color: t.noteText, fontSize: "13px", fontFamily: "'DM Sans', sans-serif" }}>
                      {tg.name}
                    </div>
                    <div
                      onClick={() => {
                        const count = countBlocksWithTag(tg.id);
                        if (count > 0 && !window.confirm(`Remove tag from ${count} block${count > 1 ? "s" : ""}?`)) return;
                        onDeleteTag(tg.id);
                      }}
                      style={{
                        width: "20px",
                        height: "20px",
                        borderRadius: "50%",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: "pointer",
                        fontSize: "12px",
                        color: t.quoteMuted,
                        transition: "opacity 0.2s",
                      }}
                    >
                      ×
                    </div>
                  </div>
                ))}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const input = e.target.elements.tagName;
                    const name = input.value.trim();
                    if (!name) return;
                    onAddTag(name);
                    input.value = "";
                  }}
                  style={{ display: "flex", gap: "8px", alignItems: "center", marginTop: "4px" }}
                >
                  <input
                    name="tagName"
                    placeholder="New tag..."
                    maxLength={24}
                    style={{
                      flex: 1,
                      padding: "6px 10px",
                      borderRadius: "6px",
                      border: t.timelineBorder,
                      background: t.noteBg,
                      color: t.noteText,
                      fontSize: "13px",
                      fontFamily: "'DM Sans', sans-serif",
                      outline: "none",
                    }}
                  />
                  <button
                    type="submit"
                    style={{
                      padding: "6px 12px",
                      borderRadius: "6px",
                      border: t.timelineBorder,
                      background: t.noteBg,
                      color: t.noteText,
                      fontSize: "12px",
                      fontFamily: "'DM Sans', sans-serif",
                      cursor: "pointer",
                    }}
                  >
                    Add
                  </button>
                </form>
              </div>
            </div>

            {/* Dark Theme Variant */}
            {theme === "dark" && (
              <div>
                <div style={{ color: t.noteText, fontSize: "13px", fontWeight: 500, marginBottom: "12px" }}>
                  Dark Theme
                </div>
                {[
                  { key: "default", label: "Default" },
                  { key: "coolMineral", label: "Cool Mineral" },
                  { key: "warmDesert", label: "Warm Desert" },
                  { key: "mutedBotanical", label: "Muted Botanical" },
                ].map((variant) => (
                  <label
                    key={variant.key}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      padding: "6px 0",
                      cursor: "pointer",
                      fontSize: "13px",
                      color: t.noteText,
                    }}
                  >
                    <input
                      type="radio"
                      name="darkVariant"
                      checked={darkVariant === variant.key}
                      onChange={() => onSetDarkVariant(variant.key)}
                      style={{ accentColor: t.noteText, cursor: "pointer" }}
                    />
                    {variant.label}
                  </label>
                ))}
              </div>
            )}

            {/* Quote Categories */}
            <div>
              <div style={{ color: t.noteText, fontSize: "13px", fontWeight: 500, marginBottom: "12px" }}>
                Quote Categories
              </div>
              {["stoic", "buddhist", "philosophical", "productivity"].map((cat) => (
                <label
                  key={cat}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    padding: "6px 0",
                    cursor: "pointer",
                    fontSize: "13px",
                    color: t.noteText,
                    textTransform: "capitalize",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={quoteCategories.includes(cat)}
                    onChange={() => onToggleQuoteCategory(cat)}
                    style={{ accentColor: t.noteText, cursor: "pointer" }}
                  />
                  {cat}
                </label>
              ))}
            </div>

            {/* Desktop App */}
            {!isElectron && (
              <div style={{ borderTop: t.timelineBorder, paddingTop: "20px" }}>
                <div style={{ color: t.noteText, fontSize: "13px", fontWeight: 500, marginBottom: "8px" }}>
                  Desktop App
                </div>
                <div style={{ color: t.quoteMuted, fontSize: "11px", marginBottom: "12px" }}>
                  Download Meridian for your desktop
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                  <a
                    href="https://github.com/aptorian/meridian/releases/latest/download/Meridian-Setup.exe"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      flex: 1,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "8px",
                      padding: "10px 12px",
                      borderRadius: "8px",
                      textDecoration: "none",
                      border: t.timelineBorder,
                      background: userPlatform === "windows" ? t.noteBg : "transparent",
                      color: t.noteText,
                      fontSize: "13px",
                      fontWeight: userPlatform === "windows" ? 500 : 400,
                    }}
                  >
                    Windows
                  </a>
                  <button
                    type="button"
                    onClick={() => setShowMacHelp((prev) => !prev)}
                    style={{
                      flex: 1,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "8px",
                      padding: "10px 12px",
                      borderRadius: "8px",
                      border: t.timelineBorder,
                      background: userPlatform === "mac" ? t.noteBg : "transparent",
                      color: t.noteText,
                      fontSize: "13px",
                      fontFamily: "'DM Sans', sans-serif",
                      cursor: "pointer",
                      fontWeight: userPlatform === "mac" ? 500 : 400,
                    }}
                  >
                    macOS
                  </button>
                </div>
                {showMacHelp && (
                  <div
                    style={{
                      marginTop: "10px",
                      padding: "12px",
                      borderRadius: "8px",
                      background: t.noteBg,
                      border: t.timelineBorder,
                    }}
                  >
                    <div style={{ color: t.noteText, fontSize: "11px", fontWeight: 500, marginBottom: "8px" }}>
                      First launch on macOS
                    </div>
                    <div style={{ color: t.quoteMuted, fontSize: "11px", lineHeight: "1.6" }}>
                      1. Open the .dmg and drag Meridian to Applications<br />
                      2. Try to open the app — macOS will block it<br />
                      3. Go to <b style={{ color: t.noteText }}>System Settings → Privacy & Security</b><br />
                      4. Scroll to the bottom and click <b style={{ color: t.noteText }}>Open Anyway</b>
                    </div>
                    <div style={{ display: "flex", gap: "8px", marginTop: "10px", alignItems: "center" }}>
                      <button
                        type="button"
                        onClick={() => openUrl("https://github.com/aptorian/meridian/releases/latest/download/Meridian.dmg")}
                        style={{
                          padding: "6px 14px",
                          borderRadius: "6px",
                          border: "none",
                          background: t.noteText,
                          color: t.bgLocked,
                          fontSize: "11px",
                          fontFamily: "'DM Sans', sans-serif",
                          fontWeight: 500,
                          cursor: "pointer",
                        }}
                      >
                        Download .dmg
                      </button>
                      <span
                        onClick={() => setShowMacHelp(false)}
                        style={{ color: t.quoteMuted, fontSize: "10px", cursor: "pointer", opacity: 0.7 }}
                      >
                        Dismiss
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Account & Live Sync */}
            <div style={{ borderTop: t.timelineBorder, paddingTop: "20px" }}>
              <div style={{ color: t.noteText, fontSize: "13px", fontWeight: 500, marginBottom: "12px" }}>
                Account & Live Sync
              </div>
              {!backendConfigured ? (
                <div style={{ color: t.quoteMuted, fontSize: "11px", lineHeight: 1.5 }}>
                  Running in offline mode (saved locally in this browser). Connect a Convex deployment in{" "}
                  <code>.env.local</code> to enable live multi-device sync and Google Calendar.
                </div>
              ) : user ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  <div style={{ color: t.quoteMuted, fontSize: "12px" }}>
                    Signed in as {user.email || user.name || "Meridian User"}
                  </div>
                  <div style={{ color: t.quoteMuted, fontSize: "11px", opacity: 0.8 }}>
                    {syncStatus === "error"
                      ? "Sync error — changes are still saved locally."
                      : syncStatus === "saving"
                        ? "Syncing..."
                        : "Live sync active across devices"}
                  </div>
                  <button
                    type="button"
                    onClick={onSignOut}
                    style={{
                      padding: "8px 16px",
                      borderRadius: "8px",
                      border: t.timelineBorder,
                      background: "transparent",
                      color: t.noteText,
                      fontSize: "13px",
                      fontFamily: "'DM Sans', sans-serif",
                      cursor: "pointer",
                    }}
                  >
                    Sign out
                  </button>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <div style={{ color: t.quoteMuted, fontSize: "11px", marginBottom: "4px" }}>
                    Sign in with Google for live sync across tabs and devices
                  </div>
                  <button
                    type="button"
                    onClick={onSignIn}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "8px",
                      padding: "10px 16px",
                      borderRadius: "8px",
                      border: t.timelineBorder,
                      background: t.noteBg,
                      color: t.noteText,
                      fontSize: "13px",
                      fontFamily: "'DM Sans', sans-serif",
                      cursor: "pointer",
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24">
                      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4" />
                      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
                      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
                    </svg>
                    Sign in with Google
                  </button>
                  {authError && (
                    <div style={{ color: theme === "dark" ? "#E89CA4" : "#a63a46", fontSize: "11px", lineHeight: 1.4 }}>{authError}</div>
                  )}
                </div>
              )}
            </div>

            {/* Multi-Account Google Calendar Sync */}
            {backendConfigured && user && (
              <div style={{ borderTop: t.timelineBorder, paddingTop: "20px" }}>
                <div
                  style={{
                    color: t.noteText,
                    fontSize: "13px",
                    fontWeight: 500,
                    marginBottom: "6px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <span>Google Calendars</span>
                  {googleAccounts.length > 0 && (
                    <button
                      type="button"
                      onClick={onRefreshCalendars}
                      disabled={calendarSyncStatus === "syncing"}
                      style={{
                        padding: "3px 8px",
                        borderRadius: "6px",
                        border: t.timelineBorder,
                        background: "transparent",
                        color: t.quoteMuted,
                        fontSize: "10px",
                        cursor: calendarSyncStatus === "syncing" ? "default" : "pointer",
                      }}
                    >
                      {calendarSyncStatus === "syncing" ? "Syncing…" : "Sync now"}
                    </button>
                  )}
                </div>
                <div style={{ color: t.quoteMuted, fontSize: "11px", marginBottom: "12px", lineHeight: 1.5 }}>
                  Live-syncs this week + next 2 weeks across all connected accounts. Older weeks freeze in Meridian history.
                </div>

                {calendarError && (
                  <div
                    style={{
                      padding: "8px 10px",
                      borderRadius: "6px",
                      border: theme === "dark" ? "1px solid rgba(232,156,164,0.4)" : "1px solid rgba(166,58,70,0.35)",
                      background: theme === "dark" ? "rgba(212,135,143,0.12)" : "rgba(166,58,70,0.08)",
                      color: theme === "dark" ? "#E89CA4" : "#a63a46",
                      fontSize: "11px",
                      marginBottom: "10px",
                      lineHeight: 1.4,
                    }}
                  >
                    {calendarError}
                  </div>
                )}

                <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                  {googleAccounts.map((acc) => {
                    const accountId = acc.id || acc._id;
                    const needsReconnect = acc.status === "reconnect_required";
                    const errorColor = theme === "dark" ? "#E89CA4" : "#a63a46";
                    const calendars = acc.calendars || [];
                    const selectedSet = new Set(acc.selectedCalendarIds || []);
                    const lastSyncedLabel = acc.lastSyncedAt
                      ? new Date(acc.lastSyncedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
                      : null;
                    return (
                      <div
                        key={accountId || acc.googleSub}
                        style={{
                          padding: "10px",
                          borderRadius: "8px",
                          border: t.timelineBorder,
                          background: t.noteBg,
                          display: "flex",
                          flexDirection: "column",
                          gap: "8px",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                          <div style={{ minWidth: 0 }}>
                            <div
                              style={{
                                fontSize: "12px",
                                fontWeight: 500,
                                color: t.noteText,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {acc.email}
                            </div>
                            {needsReconnect ? (
                              <div style={{ fontSize: "10px", color: errorColor, marginTop: "2px" }}>
                                Access expired — reconnect needed
                              </div>
                            ) : acc.lastError ? (
                              <div style={{ fontSize: "10px", color: errorColor, marginTop: "2px", lineHeight: 1.3 }}>
                                Sync issue: {acc.lastError}
                              </div>
                            ) : lastSyncedLabel ? (
                              <div style={{ fontSize: "10px", color: t.quoteMuted, marginTop: "2px" }}>
                                Synced at {lastSyncedLabel}
                              </div>
                            ) : null}
                          </div>
                          <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
                            {needsReconnect && (
                              <button
                                type="button"
                                onClick={() => onConnectGoogleAccount(acc.email)}
                                style={{
                                  padding: "3px 8px",
                                  borderRadius: "6px",
                                  border: t.timelineBorder,
                                  background: "transparent",
                                  color: t.noteText,
                                  fontSize: "10px",
                                  cursor: "pointer",
                                }}
                              >
                                Reconnect
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                if (window.confirm(`Remove ${acc.email} from Google Calendar sync? Past frozen history will stay in Meridian.`)) {
                                  onDisconnectGoogleAccount(accountId);
                                }
                              }}
                              style={{
                                padding: "3px 8px",
                                borderRadius: "6px",
                                border: t.timelineBorder,
                                background: "transparent",
                                color: t.quoteMuted,
                                fontSize: "10px",
                                cursor: "pointer",
                              }}
                            >
                              Remove
                            </button>
                          </div>
                        </div>

                        {calendars.length > 0 ? (
                          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                            {calendars.map((cal) => (
                              <label
                                key={cal.id}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "8px",
                                  padding: "2px 0",
                                  cursor: "pointer",
                                  fontSize: "12px",
                                  color: t.noteText,
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={selectedSet.has(cal.id)}
                                  onChange={() => onToggleCalendarSelection(accountId, cal.id)}
                                  style={{ accentColor: cal.backgroundColor || t.noteText, cursor: "pointer" }}
                                />
                                <div
                                  style={{
                                    width: "8px",
                                    height: "8px",
                                    borderRadius: "50%",
                                    background: cal.backgroundColor || "#7A9BBF",
                                    flexShrink: 0,
                                  }}
                                />
                                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                  {cal.summary}
                                </span>
                              </label>
                            ))}
                          </div>
                        ) : !needsReconnect ? (
                          <div style={{ color: t.quoteMuted, fontSize: "11px" }}>No calendars found</div>
                        ) : null}
                      </div>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => onConnectGoogleAccount()}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "8px",
                      width: "100%",
                      padding: "10px 14px",
                      borderRadius: "8px",
                      border: t.timelineBorder,
                      background: t.noteBg,
                      color: t.noteText,
                      fontSize: "12px",
                      fontFamily: "'DM Sans', sans-serif",
                      cursor: "pointer",
                    }}
                  >
                    + {googleAccounts.length > 0 ? "Add another Google account" : "Connect Google account"}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
