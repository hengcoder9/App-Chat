"use client";

import { Icon, MessengerIcon, TelegramIcon, paths } from "../icons";
import { UserAvatar } from "../UserAvatar";
import { BillingSetupNote } from "./Billing";
import { connectionsSummary, messengerHealth, telegramAccountsHealth, telegramBotHealth, type Health } from "./health";
import { useLang, useT } from "../LanguageProvider";
import { admin as A } from "@/lib/i18n/admin";
import { common } from "@/lib/i18n/common";
import { formatDate } from "@/lib/i18n";
import { Dot, ErrorLine, SectionHeader, SectionLink, Skeleton, StatusPill, ago, btn, card, mb, ring, useNum, type Resource, type Section, type Summary } from "./shared";

/** At a glance: each connection, the users and what's stored, with a link to where each is managed. */
export function Overview({ summary }: { summary: Summary }) {
  const t = useT();
  const { status, users, data } = summary;
  const s = status.data;
  // The storage count can be slow (it counts every message): it never holds up re-checking the connections.
  // Its card shows its own progress.
  const busy = status.loading || users.loading;
  const conn = s ? connectionsSummary(s, t) : null;
  const problems = s ? [telegramAccountsHealth(s, t), telegramBotHealth(s, t), messengerHealth(s, t)].map((h, i) => ({ h, name: [t(A.tgAccounts), t(A.tgBot), "Facebook Messenger"][i]! })).filter((x) => x.h.tone === "bad" || x.h.tone === "warn") : [];

  return (
    <div>
      <SectionHeader
        title={t(A.navOverview)}
        desc={t(A.overviewDesc)}
        actions={
          <button type="button" className={btn.secondary} disabled={busy} onClick={() => void Promise.all([status.reload(), users.reload(), data.loading ? undefined : data.reload()])}>
            <Icon d={paths.refresh} className={`size-4 ${busy ? "animate-spin" : ""}`} />
            {busy ? t(A.checking) : t(common.refresh)}
          </button>
        }
      />

      {s?.setupError && (
        <div role="alert" className="mb-4 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <Icon d={paths.alert} className="mt-0.5 size-5 shrink-0" />
          <div className="min-w-0">
            <p className="font-semibold">{t(A.hostingIncomplete)}</p>
            <p className="mt-0.5 break-words">{s.setupError}</p>
          </div>
        </div>
      )}

      {s?.billing && !s.billing.configured && (
        <div className="mb-4">
          <BillingSetupNote setup={s.billing} compact />
        </div>
      )}

      {conn && problems.length > 0 && (
        <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <p className="flex items-center gap-2 font-semibold">
            <Icon d={paths.alert} className="size-5 shrink-0" />
            {problems.length === 1 ? t(A.connNeedsAttentionOne) : t(A.connNeedAttentionMany, { count: problems.length })}
          </p>
          <ul className="mt-1.5 space-y-1 pl-7">
            {problems.map(({ h, name }) => (
              <li key={name} className="break-words">
                <b>{name}:</b> {h.hint ?? h.label}
              </li>
            ))}
          </ul>
        </div>
      )}
      {conn && !problems.length && !s?.setupError && conn.working > 0 && (
        <p role="status" className="mb-4 flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          <Icon d={paths.check} className="size-5 shrink-0" />
          {t(A.allWorking)}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <OverviewCard
          title={t(A.tgAccounts)}
          icon={<span className="grid size-10 place-items-center rounded-xl bg-telegram text-white"><TelegramIcon className="size-5" /></span>}
          res={status}
          health={s && telegramAccountsHealth(s, t)}
          manage="connections"
          extra={{ href: "/?settings=1", label: t(A.signInAccounts) }}
        >
          {s && <TelegramAccounts s={s} />}
        </OverviewCard>

        <OverviewCard
          title="Facebook Messenger"
          icon={<span className="grid size-10 place-items-center rounded-xl bg-messenger text-white"><MessengerIcon className="size-5" /></span>}
          res={status}
          health={s && messengerHealth(s, t)}
          manage="connections"
          extra={{ href: "/?settings=1", label: t(A.connectPages) }}
        >
          {s && <Messenger s={s} />}
        </OverviewCard>

        <OverviewCard
          title={t(A.tgBot)}
          icon={<span className="grid size-10 place-items-center rounded-xl bg-telegram/15 text-telegram"><TelegramIcon className="size-5" /></span>}
          res={status}
          health={s && telegramBotHealth(s, t)}
          manage="connections"
        >
          {s && <Bot s={s} />}
        </OverviewCard>

        <OverviewCard
          title={t(A.navUsers)}
          icon={<span className="grid size-10 place-items-center rounded-xl bg-ink text-on-ink"><Icon d={paths.users} className="size-5" /></span>}
          res={users}
          health={users.data && { tone: "ok", label: t(users.data.length === 1 ? A.usersOne : A.usersMany, { count: users.data.length }) }}
          manage="users"
        >
          {users.data && <UsersBody list={users.data} />}
        </OverviewCard>

        <OverviewCard
          title={t(A.storage)}
          icon={<span className="grid size-10 place-items-center rounded-xl bg-paper text-ink ring-1 ring-line"><Icon d={paths.database} className="size-5" /></span>}
          res={data}
          health={data.data && { tone: "ok", label: t(A.filesSize, { size: mb(data.data.files.bytes) }) }}
          manage="data"
          className="lg:col-span-2"
        >
          {data.data && <Storage d={data.data} />}
        </OverviewCard>
      </div>
    </div>
  );
}

function OverviewCard<T>({
  title,
  icon,
  res,
  health,
  manage,
  extra,
  className = "",
  children,
}: {
  title: string;
  icon: React.ReactNode;
  res: Resource<T>;
  health?: Health | null;
  manage: Section;
  extra?: { href: string; label: string };
  className?: string;
  children: React.ReactNode;
}) {
  const t = useT();
  const first = res.data === undefined;
  return (
    <section className={`${card} flex min-w-0 flex-col p-4 sm:p-5 ${className}`} aria-busy={res.loading || undefined}>
      <div className="flex items-center gap-3">
        {icon}
        <h3 className="min-w-0 flex-1 truncate font-semibold">{title}</h3>
        {health && !first && <StatusPill tone={health.tone} label={health.label} />}
      </div>

      <div className="mt-4 min-w-0 flex-1">
        {first && res.error ? (
          <ErrorLine error={res.error} onRetry={() => void res.reload()} />
        ) : first ? (
          <div className="space-y-2.5" role="status" aria-label={t(A.loadingX, { name: title })}>
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : (
          <>
            {children}
            {health?.hint && health.tone !== "ok" && <p className={`mt-3 text-sm break-words ${health.tone === "bad" ? "text-rose-700 dark:text-rose-400" : health.tone === "warn" ? "text-amber-800 dark:text-amber-400" : "text-muted"}`}>{health.hint}</p>}
            {res.error && (
              <div className="mt-3">
                <ErrorLine error={t(A.couldntRefreshX, { error: res.error })} onRetry={() => void res.reload()} />
              </div>
            )}
          </>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
        {extra && (
          <a href={extra.href} className={btn.ghost}>
            {extra.label}
          </a>
        )}
        <SectionLink to={manage} className={`inline-flex min-h-11 items-center sm:min-h-10 gap-1 rounded-xl px-3 py-2 text-sm font-semibold text-messenger transition hover:bg-messenger/5 ${ring}`} aria-label={t(A.manageX, { name: title })}>
          {t(A.manage)}
          <Icon d={paths.chevron} className="size-4" />
        </SectionLink>
      </div>
    </section>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return <li className="flex min-w-0 items-start gap-2.5 py-2 first:pt-0 last:pb-0">{children}</li>;
}

function TelegramAccounts({ s }: { s: NonNullable<Summary["status"]["data"]> }) {
  const t = useT();
  const { lang } = useLang();
  const tg = s.telegramUser;
  if (!tg.available) return <p className="text-sm text-muted">{t(A.tgAppNotSetUp)}</p>;
  const accounts = tg.accounts ?? [];
  if (!accounts.length) return <p className="text-sm text-muted">{t(A.noTgAccount)}</p>;
  return (
    <ul className="divide-y divide-line">
      {accounts.map((a) => (
        <Row key={a.id}>
          <Dot tone={!a.connected ? "bad" : a.syncError ? "warn" : "ok"} className="mt-1.5" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{a.name || t(A.telegramAccount)}</p>
            <p className="text-xs break-words text-muted">
              {!a.connected ? <span className="text-rose-700 dark:text-rose-400">{a.error ? t(A.signedOutErr, { error: a.error }) : t(A.signedOut)}</span> : a.syncError ? <span className="text-amber-800 dark:text-amber-400">{t(A.syncProblemErr, { error: a.syncError })}</span> : a.lastSync ? t(A.syncedAgo, { ago: ago(a.lastSync, lang) }) : t(A.connectedNotSynced)}
              {a.live ? ` · ${t(A.live)}` : ""}
              {a.ownerName ? ` · ${t(A.byName, { name: a.ownerName })}` : ""}
            </p>
          </div>
        </Row>
      ))}
    </ul>
  );
}

function Bot({ s }: { s: NonNullable<Summary["status"]["data"]> }) {
  const t = useT();
  const b = s.telegram;
  if (!b.configured) return <p className="text-sm text-muted">{t(A.botOptionalHint)}</p>;
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
      <dt className="text-muted">{t(A.bot)}</dt>
      <dd className="truncate font-medium">{b.account ?? t(A.unknown)}</dd>
      <dt className="text-muted">{t(A.receivesBy)}</dt>
      <dd>{b.mode === "webhook" ? (b.connected && !b.error ? t(A.webhookOkParen) : "Webhook") : b.mode === "polling" ? "Polling" : (b.mode ?? t(A.unknown))}</dd>
    </dl>
  );
}

function Messenger({ s }: { s: NonNullable<Summary["status"]["data"]> }) {
  const t = useT();
  const { lang } = useLang();
  const m = s.messenger;
  const pages = m.pages ?? [];
  return (
    <div className="space-y-3">
      {pages.length ? (
        <ul className="divide-y divide-line">
          {pages.map((p) => (
            <Row key={p.id}>
              <Dot tone={p.tokenError ? "bad" : p.subscribed === false || p.subscribeError ? "warn" : "ok"} className="mt-1.5" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{p.name}</p>
                <p className="text-xs break-words text-muted">
                  {p.tokenError ? <span className="text-rose-700 dark:text-rose-400">{t(A.connectAgainErr, { error: p.tokenError })}</span> : p.subscribed === false || p.subscribeError ? <span className="text-amber-800 dark:text-amber-400">{t(A.notReceivingMessages)}{p.subscribeError ? `: ${p.subscribeError}` : ""}</span> : t(A.receivingMessages)}
                  {p.connectedByName ? ` · ${t(A.byName, { name: p.connectedByName })}` : ""}
                </p>
              </div>
            </Row>
          ))}
        </ul>
      ) : m.configured ? (
        // A Page token from the server's environment (no Page connected with Facebook Login).
        <p className="text-sm break-words">
          <span className="text-muted">{t(A.pageToken)}</span> {m.account ? <b className="font-medium">{m.account}</b> : <span className="text-muted">{t(A.couldntReadPageName)}</span>}
          {m.mode && m.mode !== "Page token" ? <span className="text-muted"> · {m.mode}</span> : null}
        </p>
      ) : (
        <p className="text-sm text-muted">{m.setup?.app ? t(A.metaAppNoPage) : t(A.metaAppNotSetUp)}</p>
      )}
      {(m.configured || m.setup?.app) && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted">Webhook</dt>
          <dd>{m.setup?.verifiedAt ? t(A.verifiedAgo, { ago: ago(m.setup.verifiedAt, lang) }) : m.setup?.verifyTokenSet ? t(A.notVerifiedYet) : t(A.noVerifyToken)}</dd>
          <dt className="text-muted">{t(A.lastEvent)}</dt>
          <dd>{m.setup?.lastEventAt ? ago(m.setup.lastEventAt, lang) : t(A.noneYet)}</dd>
        </dl>
      )}
    </div>
  );
}

function UsersBody({ list }: { list: { id: string; name: string; avatarUrl?: string; role: string }[] }) {
  const t = useT();
  const num = useNum();
  const admins = list.filter((u) => u.role === "admin").length;
  const members = list.length - admins;
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <p className="text-3xl font-bold tracking-tight tabular-nums">{num(list.length)}</p>
        <p className="text-sm text-muted">
          {t(admins === 1 ? A.adminsOne : A.adminsMany, { count: admins })} · {t(members === 1 ? A.membersOne : A.membersMany, { count: members })}
        </p>
      </div>
      <div className="flex -space-x-2" aria-hidden>
        {list.slice(0, 5).map((u) => (
          <UserAvatar key={u.id} name={u.name} src={u.avatarUrl} className="size-9 text-xs ring-2 ring-surface" />
        ))}
        {list.length > 5 && <span className="grid size-9 place-items-center rounded-full bg-paper text-xs font-semibold text-muted ring-2 ring-surface">+{list.length - 5}</span>}
      </div>
    </div>
  );
}

function Storage({ d }: { d: NonNullable<Summary["data"]["data"]> }) {
  const t = useT();
  const num = useNum();
  const { lang } = useLang();
  const tiles: [string, string, string?][] = [
    [t(A.chats), num(d.chats)],
    [t(A.messages), num(d.messages)],
    [t(A.storedFiles), num(d.files.files), mb(d.files.bytes)],
  ];
  return (
    <div>
      <dl className="grid grid-cols-3 gap-2 sm:gap-3">
        {tiles.map(([label, value, sub]) => (
          <div key={label} className="min-w-0 rounded-xl bg-paper px-3 py-2.5">
            <dt className="truncate text-xs text-muted">{label}</dt>
            <dd className="truncate text-lg font-bold tracking-tight tabular-nums sm:text-xl">{value}</dd>
            {sub && <dd className="truncate text-xs text-muted">{sub}</dd>}
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-muted">{d.statsSince ? t(A.statsSinceDate, { date: formatDate(lang, d.statsSince, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" }) }) : t(A.statsAllMessages)}</p>
    </div>
  );
}
