/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { NicknameIconFactory } from "@api/NicknameIcons";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Flex } from "@components/Flex";
import { GithubIcon } from "@components/Icons";
import { Text } from "@components/Text";
import { openUserProfile } from "@utils/discord";
import definePlugin, { IconComponent, OptionType } from "@utils/types";
import { saveFile } from "@utils/web";
import { IconUtils, Menu, Modal, openModal, TextInput, UserStore, useState, useStateFromStores } from "@webpack/common";

interface AvatarRecord {
    at: number;
    userId: string;
    who: string;
    oldUrl: string;
    newUrl: string;
}

const MAX_HISTORY_PER_USER = 100;
const MAX_CACHED_AVATARS = 100;
const snapshots = new Map<string, { avatar: string | null; }>();
const avatarCache = new Map<string, string>();

function nameOf(user: any): string {
    return user?.globalName || user?.username || user?.id || "?";
}

function avatarUrl(userId: string, avatarHash: string | null, discriminator?: string | null): string {
    if (avatarHash) {
        const ext = avatarHash.startsWith("a_") ? "gif" : "png";
        return `https://cdn.discordapp.com/avatars/${userId}/${avatarHash}.${ext}`;
    }
    return IconUtils.getDefaultAvatarURL(userId, discriminator ?? undefined);
}

function getHistory(): AvatarRecord[] {
    const raw = settings.store.history;
    if (!Array.isArray(raw)) return [];
    return raw.map(record => ({ ...record }));
}

function pushRecord(record: AvatarRecord) {
    const history = getHistory();
    history.push(record);
    const byUser = new Map<string, AvatarRecord[]>();
    for (const r of history) {
        const list = byUser.get(r.userId) ?? [];
        list.push(r);
        byUser.set(r.userId, list);
    }
    settings.store.history = Array.from(byUser.values())
        .flatMap(list => list.slice(-MAX_HISTORY_PER_USER))
        .sort((a, b) => a.at - b.at);
}

async function fetchAsDataUrl(url: string): Promise<string | null> {
    try {
        const response = await fetch(url);
        if (response.status !== 200) return null;
        const blob = await response.blob();
        return await new Promise(resolve => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : null);
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(blob);
        });
    } catch { return null; }
}

function cacheSet(userId: string, dataUrl: string) {
    avatarCache.set(userId, dataUrl);
    if (avatarCache.size > MAX_CACHED_AVATARS) {
        const first = avatarCache.keys().next().value;
        if (first) avatarCache.delete(first);
    }
}

async function cacheAvatar(userId: string, avatarHash: string | null, discriminator?: string | null) {
    if (avatarCache.has(userId)) return;
    const cached = await fetchAsDataUrl(avatarUrl(userId, avatarHash, discriminator));
    if (cached) cacheSet(userId, cached);
}

async function observeUser(user: any) {
    if (!user?.id) return;
    if (!settings.store.includeSelf && user.id === UserStore.getCurrentUser()?.id) return;
    if (user.avatar === undefined) return; // event doesn't carry avatar info; don't infer a change

    const userId = user.id;
    const currentAvatar: string | null = user.avatar ?? null;
    const previous = snapshots.get(userId);

    if (previous && previous.avatar !== currentAvatar) {
        let oldUrl = avatarCache.get(userId);
        if (!oldUrl) {
            if (previous.avatar) {
                const oldCdn = avatarUrl(userId, previous.avatar, user.discriminator);
                oldUrl = await fetchAsDataUrl(oldCdn) ?? oldCdn;
            } else {
                const defaultUrl = avatarUrl(userId, null, user.discriminator);
                oldUrl = await fetchAsDataUrl(defaultUrl) ?? defaultUrl;
            }
        }

        let newUrl: string;
        if (currentAvatar) {
            const newCdn = avatarUrl(userId, currentAvatar, user.discriminator);
            const cached = await fetchAsDataUrl(newCdn);
            newUrl = cached ?? newCdn;
            if (cached) cacheSet(userId, cached); else avatarCache.delete(userId);
        } else {
            const defaultUrl = avatarUrl(userId, null, user.discriminator);
            const cached = await fetchAsDataUrl(defaultUrl);
            newUrl = cached ?? defaultUrl;
            if (cached) cacheSet(userId, cached); else avatarCache.delete(userId);
        }

        pushRecord({ at: Date.now(), userId, who: nameOf(user), oldUrl, newUrl });
    } else if (!avatarCache.has(userId)) {
        const cached = await fetchAsDataUrl(avatarUrl(userId, currentAvatar, user.discriminator));
        if (cached) cacheSet(userId, cached);
    }

    snapshots.set(userId, { avatar: currentAvatar });
}

const AvatarHistoryIcon: IconComponent = ({ height = 20, width = 20, className }) => (
    <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        width={width}
        height={height}
        className={className}
    >
        <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <polyline points="21 15 16 10 5 21" />
    </svg>
);

function dataUrlToFile(url: string): File {
    const comma = url.indexOf(",");
    const meta = url.slice(0, comma);
    const payload = url.slice(comma + 1);
    const mime = meta.slice(5).split(";")[0] || "image/png";
    let bytes: Uint8Array<ArrayBuffer>;
    if (meta.includes(";base64")) {
        const bin = atob(payload);
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
        bytes = new Uint8Array(new TextEncoder().encode(decodeURIComponent(payload)));
    }
    const ext = mime.includes("jpeg") ? "jpg" : mime.includes("gif") ? "gif" : mime.includes("webp") ? "webp" : "png";
    return new File([bytes], `avatar.${ext}`, { type: mime });
}

async function downloadImage(url: string) {
    try {
        if (url.startsWith("data:")) { saveFile(dataUrlToFile(url)); return; }

        const response = await fetch(url);
        if (response.status !== 200) return;
        const data = await response.blob();
        const name = (() => { try { return new URL(url).pathname.split("/").pop() || "avatar.png"; } catch { return "avatar.png"; } })();
        const file = new File([data], name, { type: data.type });
        saveFile(file);
    } catch (error) {
        console.error("[AvatarHistory] failed to save image", error);
    }
}

function ImageViewerModal({ src, url, alt, ...modalProps }: any) {
    return (
        <Modal {...modalProps} title={alt} size="xl">
            <div style={{ display: "flex", justifyContent: "center", alignItems: "center", background: "#000", borderRadius: "8px", minHeight: "320px", height: "85vh", overflow: "auto", width: "100%", maxWidth: "100%", margin: "0 auto" }}>
                <img
                    src={src}
                    alt={alt}
                    style={{ width: "100%", height: "100%", maxWidth: "100%", maxHeight: "100%", objectFit: "contain", imageRendering: "auto" }}
                />
            </div>
            <Flex justifyContent="flex-end" gap="0.6em">
                <Button size="small" onClick={() => downloadImage(url)}>
                    حفظ
                </Button>
            </Flex>
        </Modal>
    );
}

async function openImageViewer(url: string, alt: string) {
    let src = url;
    if (!url.startsWith("data:")) {
        try {
            const response = await fetch(url);
            if (response.ok) {
                const blob = await response.blob();
                src = URL.createObjectURL(blob);
            }
        } catch { }
    }

    openModal(props => (
        <ErrorBoundary>
            <ImageViewerModal {...props} src={src} url={url} alt={alt} />
        </ErrorBoundary>
    ));
}

function imgCell(url: string, alt: string, userId: string) {
    const fallback = IconUtils.getDefaultAvatarURL(userId, UserStore.getUser(userId)?.discriminator ?? undefined);
    const bigUrl = url.startsWith("data:") ? url : String(url).replace(/\?size=\d+$/, "");

    return (
        <img
            src={url}
            alt={alt}
            style={{ width: "48px", height: "48px", borderRadius: "50%", objectFit: "cover", background: "var(--background-secondary)", cursor: "pointer" }}
            onClick={() => openImageViewer(bigUrl, alt)}
            onError={e => {
                const img = e.currentTarget;
                if (img.src !== fallback) img.src = fallback;
            }}
        />
    );
}

const HistoryList = ErrorBoundary.wrap(function HistoryList({ userId, query }: { userId?: string; query?: string; }) {
    let records = getHistory().slice().reverse();
    if (userId) records = records.filter(record => record.userId === userId);

    const q = query?.trim().toLowerCase();
    if (q) {
        records = records.filter(record =>
            [record.who, record.userId]
                .some(value => String(value ?? "").toLowerCase().includes(q)));
    }
    const shown = records.slice(0, 100);

    const cell = { padding: "8px", border: "1px solid var(--background-tertiary)", verticalAlign: "top" };

    return (
        <div style={{ maxHeight: "560px", overflowY: "auto", width: "100%" }}>
            {shown.length === 0
                ? <Text style={{ opacity: 0.7 }}>ما فيه تغييرات صور مسجلة لهذا الشخص.</Text>
                : (
                    <table style={{ width: "100%", borderCollapse: "collapse", userSelect: "text" }}>
                        <thead>
                            <tr>
                                {["الشخص", "قبل التغيير", "بعد التغيير", "التاريخ"].map(header => (
                                    <th key={header} style={{ ...cell, textAlign: "start", fontSize: "16px", opacity: 1, fontWeight: 700, position: "sticky", top: 0, zIndex: 1, background: "var(--background-primary)" }}>{header}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {shown.map((record, index) => (
                                <tr key={`${record.at}-${index}`}>
                                    <td style={{ ...cell, fontSize: "14px", fontWeight: 600 }}>
                                        {UserStore.getUser(record.userId)?.username ?? record.who}
                                    </td>
                                    <td style={cell}>
                                        {imgCell(record.oldUrl, "قبل", record.userId)}
                                    </td>
                                    <td style={cell}>
                                        {imgCell(record.newUrl, "بعد", record.userId)}
                                    </td>
                                    <td style={{ ...cell, fontSize: "12px", opacity: 0.8 }}>
                                        {new Date(record.at).toLocaleDateString()} - {new Date(record.at).toLocaleTimeString()}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
        </div>
    );
}, { noop: false });

function openHistoryModal(userId: string, who: string) {
    openModal(props => (
        <ErrorBoundary>
            <Modal {...props} title={`سجل صور ${who}`} size="xl">
                <Flex flexDirection="column" gap="0.8em">
                    <HistoryList userId={userId} />
                    <Flex justifyContent="flex-end">
                        <Button size="small" variant="dangerPrimary" onClick={() => { settings.store.history = []; }}>
                            مسح السجل
                        </Button>
                    </Flex>
                </Flex>
            </Modal>
        </ErrorBoundary>
    ));
}

const renderAvatarHistoryIcon: NicknameIconFactory = ({ userId }) => {
    const user = UserStore.getUser(userId);
    try {
        if (!avatarCache.has(userId)) void cacheAvatar(userId, user?.avatar ?? null, user?.discriminator ?? undefined);
    } catch { }
    return (
        <button
            type="button"
            aria-label="سجل الصور"
            onClick={() => openHistoryModal(userId, nameOf(user))}
            style={{ background: "none", border: 0, padding: 0, cursor: "pointer", display: "inline-flex", color: "#FACC15" }}
        >
            <AvatarHistoryIcon height={24} width={24} />
        </button>
    );
};

const MyProfile = ErrorBoundary.wrap(function MyProfile() {
    const user = useStateFromStores([UserStore], () => UserStore.getCurrentUser());
    const name = nameOf(user);
    const username = user?.username ?? name;
    const avatarSrc = typeof user?.getAvatarURL === "function"
        ? user.getAvatarURL(undefined, 256, true)
        : IconUtils.getDefaultAvatarURL(user?.id ?? "0", user?.discriminator ?? undefined);
    const openMyProfile = () => { if (user?.id) void openUserProfile(user.id); };
    return (
        <Flex
            alignItems="center"
            gap="0.6em"
            onClick={openMyProfile}
            style={{ marginTop: "0.5em", padding: "8px", borderRadius: "8px", background: "var(--background-secondary)", cursor: "pointer" }}
        >
            <img src={avatarSrc} alt="" width={48} height={48} style={{ borderRadius: "50%", objectFit: "cover" }} />
            <Flex flexDirection="column">
                <Text style={{ fontWeight: 600 }}>{name}</Text>
                <Text style={{ fontSize: "12px", opacity: 0.7 }}>@{username}</Text>
            </Flex>
        </Flex>
    );
}, { noop: false });

const HistoryViewer = ErrorBoundary.wrap(function HistoryViewer() {
    const [query, setQuery] = useState("");
    const [, forceUpdate] = useState(0);

    return (
        <Flex flexDirection="column" gap="0.6em" style={{ marginTop: "0.5em" }}>
            <MyProfile />
            <TextInput value={query} onChange={setQuery} placeholder="ابحث بالاسم أو الإيدي..." />
            <Flex gap="0.6em" alignItems="center">
                <Button
                    size="small"
                    variant="dangerPrimary"
                    onClick={() => {
                        settings.store.history = [];
                        forceUpdate(value => value + 1);
                    }}
                >
                    مسح السجل
                </Button>
                <Text style={{ fontSize: "12px", opacity: 0.7 }}>
                    {getHistory().length} تغيير مسجّل
                </Text>
            </Flex>
            <HistoryList query={query} />
        </Flex>
    );
}, { noop: false });

const settings = definePluginSettings({
    history: {
        type: OptionType.CUSTOM,
        default: [] as AvatarRecord[]
    },
    includeSelf: {
        type: OptionType.BOOLEAN,
        description: "سجّل تغييرات صورتك أنت أيضاً",
        default: true
    },
    viewer: {
        type: OptionType.COMPONENT,
        description: "",
        component: HistoryViewer
    }
});

const GITHUB_URL = "https://github.com/ALISSNIPER/Vencord-avatar-history";

const SettingsAbout = ErrorBoundary.wrap(function SettingsAbout() {
    return (
        <Flex flexDirection="column" gap="0.5em" style={{ marginTop: "0.5em" }}>
            <Flex alignItems="center" gap="0.6em">
                <a href={GITHUB_URL} target="_blank" rel="noreferrer" aria-label="GitHub" title="GitHub">
                    <GithubIcon height={24} width={24} />
                </a>
                <a href={GITHUB_URL} target="_blank" rel="noreferrer">
                    GitHub: ALISSNIPER/Vencord-avatar-history
                </a>
            </Flex>
            <a href={GITHUB_URL} target="_blank" rel="noreferrer">
                Download / install instructions
            </a>
        </Flex>
    );
}, { noop: false });

const profileMenuPatch: NavContextMenuPatchCallback = (children, props: any) => {
    try {
        const userId = props?.user?.id;
        if (!userId) return;

        children.push(
            <Menu.MenuItem
                id="vc-avatar-history"
                label="سجل الصور (Avatar History)"
                icon={AvatarHistoryIcon}
                leadingAccessory={{ type: "icon", icon: AvatarHistoryIcon }}
                action={() => openHistoryModal(userId, nameOf(props.user))}
            />
        );
    } catch (error) {
        console.error("[AvatarHistory] profile menu failed", error);
    }
};

export default definePlugin({
    name: "AvatarHistory",
    description: "يسجّل تغييرات الصور الشخصية (أفاتار) ويعرض صورة قبل التغيير وبعد التغيير — بدون إشعارات",
    authors: [{ name: "ALI SSNIPER", id: 479524965733892119n }],
    settings,
    settingsAboutComponent: SettingsAbout,
    contextMenus: {
        "user-profile-overflow-menu": profileMenuPatch
    },
    renderNicknameIcon: renderAvatarHistoryIcon,

    start() {
        try {
            for (const user of Object.values(UserStore.getUsers() ?? {})) {
                if (user?.id) {
                    snapshots.set(user.id, { avatar: (user as any).avatar ?? null });
                }
            }
        } catch (error) {
            console.error("[AvatarHistory] failed to seed snapshots", error);
        }
    },

    stop() {
        snapshots.clear();
        avatarCache.clear();
    },

    flux: {
        async USER_UPDATE(event: any) {
            try {
                await observeUser(event?.user);
            } catch (error) {
                console.error("[AvatarHistory] USER_UPDATE failed", error);
            }
        }
    }
});
