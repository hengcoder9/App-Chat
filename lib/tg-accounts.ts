/*
 * Several Telegram accounts can be signed in at once. Each has an id:
 * - "main": the first account. It keeps the key names and chat ids from before there could be more
 *   than one (telegramUser.session, telegram:u<peer>…), so data saved then still works unchanged.
 * - any other: 8 hex characters. Its keys get "@<id>" and its chats are telegram:u<id>_<peer>, so two
 *   accounts in the same group have a chat each, and nothing of one account is ever used by another.
 */

export const MAIN = "main";

/** Ids of the accounts besides "main" (meta key holding a JSON array). */
export const ACCOUNTS_KEY = "tgu.accounts";

/** A valid account id from a request, or null. Missing means "main" (links made before accounts existed). */
export function parseAccount(v: string | null | undefined): string | null {
  if (v == null || v === "" || v === MAIN) return MAIN;
  return /^[a-f0-9]{8}$/.test(v) ? v : null;
}

/** The account a Telegram-account chat belongs to. */
export const accountOf = (c: { accountId?: string }) => c.accountId || MAIN;

/** accountId as stored on a chat: none for "main" (as before), else the id. */
export const storedAccount = (acct: string) => (acct === MAIN ? undefined : acct);

export const tgConvId = (acct: string, peer: string) => (acct === MAIN ? `telegram:u${peer}` : `telegram:u${acct}_${peer}`);

/** "&acct=<id>" for links of a non-main account. */
export const acctParam = (acct: string) => (acct === MAIN ? "" : `&acct=${acct}`);

/** Every store key of one account. Prefixes end in ":" and never match another account's keys. */
export function tgKeys(acct: string) {
  const s = acct === MAIN ? "" : `@${acct}`;
  return {
    session: `telegramUser.session${s}`,
    me: `telegramUser.me${s}`,
    /** The Telegram user id, so signing in to the same account again replaces it instead of adding it twice. */
    uid: `telegramUser.uid${s}`,
    owner: `telegramUser.owner${s}`,
    /** When it was signed in (shown in Settings with the owner's name). */
    connectedAt: `telegramUser.connectedAt${s}`,
    error: `telegramUser.error${s}`,
    syncLast: `tg.sync.lastAt${s}`,
    syncError: `tg.sync.error${s}`,
    syncMark: `tg.sync.at${s}`,
    flood: `tg.flood.until${s}`,
    peer: `tgu.peer${s}:`,
    top: `tgu.top${s}:`,
    readPending: `tgu.readPending${s}:`,
    hist: `tgu.hist${s}:`,
    want: `tg.wantAvatar${s}:`,
    /**
     * The account's chat folders (JSON list of TgFolder), and when they were last fetched (negative: that try
     * failed with none stored, so the next one comes sooner).
     */
    folders: `tg.folders.list${s}`,
    foldersAt: `tg.folders.at${s}`,
    /** Default mute of private chats, groups and channels (JSON MuteDefaults), fetched with the folders. */
    muteDefaults: `tg.folders.mute${s}`,
    lease: `telegram${s}`,
  };
}

/** Where a message's file is stored. */
export const mediaKey = (acct: string, peer: string, id: number) => (acct === MAIN ? `media/tg/${peer}_${id}` : `media/tg/${acct}/${peer}_${id}`);
