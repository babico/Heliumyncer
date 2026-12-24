// Bilingual (English / Turkish) translation table and helpers for Heliumyncer.
// UI pages use data-i18n attributes (static HTML) and t() (dynamic JS).
// The service worker uses t() for notifications, menus and error messages.
// Language preference is stored in chrome.storage.local under `hs.lang`.

export const LANG_KEY = 'hs.lang';
export const SUPPORTED_LANGS = ['en', 'tr'];
const DEFAULT_LANG = 'en';

const MESSAGES = {
  en: {
    // Language selector
    'lang.label': 'Language',
    'lang.en': 'English',
    'lang.tr': 'Turkish',

    // Navigation / titles
    'title.options': 'Heliumyncer — Settings',
    'nav.overview': 'Overview',
    'nav.connect': 'Connection & Account',
    'nav.syncSection': 'Sync',
    'nav.sync': 'Scope & Preferences',
    'nav.history': 'History',
    'nav.tabs': 'Open Tabs & Live',
    'nav.sessions': 'Sessions',
    'nav.extensions': 'Extensions',
    'nav.extsettings': 'Extension Settings',
    'nav.reading': 'Reading List',
    'nav.settings': 'Settings',
    'nav.versions': 'Versions',
    'nav.securitySection': 'Security',
    'nav.devices': 'Devices & PQ',
    'nav.about': 'About',

    // Generic
    'status.notConnected': 'Not connected',
    'status.connected': 'Connected',
    'status.paused': 'Paused',
    'status.error': 'Error',
    'status.syncing': 'Syncing…',
    'status.ready': 'Ready · connected',
    'action.syncNow': 'Sync now',
    'action.pause': 'Pause',
    'action.resume': 'Resume',
    'action.refresh': 'Refresh',
    'action.search': 'Search',
    'action.logout': 'Sign out',
    'action.checkServer': 'Check server',
    'action.restore': 'Restore',
    'action.delete': 'Delete',
    'action.install': 'Install',
    'action.storePage': 'Store page',
    'action.reload': 'Reload',
    'action.download': 'Download',
    'action.restoreSession': 'Restore session',
    'action.pqPair': 'PQ Pair',
    'action.revokeDevice': 'Remove device',
    'label.thisDevice': 'this device',
    'label.device': 'Device',
    'label.group': 'group',
    'label.pinned': 'pin',
    'label.untagged': '(untagged)',
    'label.session': 'Session',
    'label.manualVersion': 'Manual version',
    'label.autoBackup': 'Automatic backup',
    'label.disabledSuffix': '(disabled)',

    // Time
    'time.never': 'never',
    'time.justNow': 'just now',
    'time.minutesAgo': '{n} min ago',
    'time.hoursAgo': '{n} h ago',
    'time.daysAgo': '{n} d ago',

    // Connection & account
    'connect.lead': 'Heliumyncer runs on your own server. Your password never leaves the device: data is encrypted with AES-256-GCM, and the server only sees ciphertext.',
    'connect.connectedAccount': 'Connected account',
    'field.server': 'Server',
    'field.user': 'User',
    'field.device': 'Device',
    'field.deviceId': 'Device ID',
    'connect.changePassword': 'Change password',
    'placeholder.newPassword': 'New password (at least 8 characters)',
    'connect.changePasswordBtn': 'Change password',
    'connect.changePasswordHint': 'Changing the password keeps your data; only the key bundle is wrapped with the new password and other devices are signed out.',
    'connect.connectServer': 'Connect to server',
    'field.serverAddress': 'Server address',
    'auth.login': 'Sign in',
    'auth.register': 'Create account',
    'field.username': 'Username',
    'field.password': 'Password',
    'field.deviceName': 'Device name',
    'placeholder.username': 'username',
    'placeholder.deviceName': 'Home PC',
    'placeholder.minPassword': 'at least 8 characters',
    'field.inviteCode': 'Invite code',
    'connect.inviteHint': 'The invite code is in the server logs: <code>docker logs helium-syncer</code> or <code>helium-syncer invite</code>.',
    'auth.checkingServer': 'Checking…',
    'auth.serverInfoOk': 'OK · {service} v{version} · registration: {registration} · PQ: {kem}',
    'auth.connecting': 'Connecting…',
    'auth.connected': 'Connected.',
    'registration.invite': 'invite',
    'registration.open': 'open',
    'registration.closed': 'closed',
    'sidebar.serverVersion': 'server v{version}',

    // Overview
    'overview.lead': 'Sync status and summary.',
    'overview.quickAccess': 'Quick access',
    'overview.quickHistory': 'History search',
    'overview.quickTabs': 'Open tabs',
    'overview.quickExtensions': 'Missing extensions',
    'overview.quickVersions': 'Versions',
    'overview.stats.status': 'Status',
    'overview.stats.lastSync': 'Last sync',
    'overview.stats.thisDevice': 'This device',
    'overview.stats.server': 'Server',
    'overview.stats.bookmarks': 'Bookmarks',
    'overview.stats.bookmarksValue': '{urls} URLs · {folders} folders',
    'overview.stats.historyArchive': 'History archive',
    'overview.stats.records': '{count} records',
    'overview.stats.pendingUpload': '{count} pending upload',
    'overview.stats.localExtensions': 'Extensions on this device',
    'overview.stats.remoteTabs': 'Remote device tabs',
    'overview.stats.remoteTabsValue': '{devices} devices · {live} live',
    'overview.stats.remoteExtensions': 'Remote extension lists',
    'overview.stats.devicesCount': '{count} devices',
    'overview.stats.versions': 'Versions',
    'overview.stats.encryptedSnapshot': 'encrypted snapshots',
    'overview.stats.encryption': 'Encryption',
    'overview.stats.encryptionValue': 'E2EE · AES-256-GCM · PQ-ready (X25519+ML-KEM-768)',
    'overview.decryptError': 'Last decryption error: #{seq} ({collection}) — {message}',
    'overview.envelopeError': 'Last PQ envelope error: {message}',
    'overview.readingListLastSync': 'Reading list last sync: {device} · {time}',

    // Scope & preferences
    'sync.lead': 'Choose which data is synced. Disabled collections are not changed locally.',
    'field.liveMode': 'Live tab mode',
    'liveMode.all': 'All tabs',
    'liveMode.pinnedGrouped': 'Pinned + grouped tabs only',
    'liveMode.pinnedGroupedShort': 'pinned+grouped',
    'liveMode.off': 'off',
    'sync.publishNow': 'Publish now',
    'sync.publishHint': 'Send the current state of a collection to the server right away.',
    'pref.bookmarks.label': 'Bookmarks',
    'pref.bookmarks.desc': 'Bookmark tree; matching entries are merged on first sync, both sides are kept on conflict.',
    'pref.history.label': 'History',
    'pref.history.desc': "New visits + searchable history archive; other devices' visits appear in the archive with real timestamps.",
    'pref.openTabs.label': 'Open tabs (list)',
    'pref.openTabs.desc': "Other devices' open tabs are listed via periodic snapshots.",
    'pref.sendTab.label': 'Send tab',
    'pref.sendTab.desc': 'Open the active tab on another device (via inbox).',
    'pref.liveTabs.label': 'Live tab mirror',
    'pref.liveTabs.desc': 'Tabs of the focused window are mirrored in real time in a separate window on other devices.',
    'pref.tabGroups.label': 'Tab groups',
    'pref.tabGroups.desc': 'Tab group titles, colors and state.',
    'pref.sessions.label': 'Sessions / snapshots',
    'pref.sessions.desc': 'Snapshot of open windows; can be restored on another device.',
    'pref.extensions.label': 'Extension list + state',
    'pref.extensions.desc': 'Installed extensions and enabled/disabled state.',
    'pref.extensionSettings.label': 'Extension settings',
    'pref.extensionSettings.desc': 'Our own settings + encrypted settings bundles for other extensions.',
    'pref.readingList.label': 'Reading list',
    'pref.readingList.desc': 'Chromium Reading List entries, bidirectional.',
    'pref.settings.label': 'Settings',
    'pref.settings.desc': 'Supported browser settings accessible via chrome.privacy + Heliumyncer preferences.',
    'pref.versions.label': 'Versions / restore',
    'pref.versions.desc': 'Automatic and manual encrypted snapshots; restore.',

    // Collections
    'col.bookmarks': 'Bookmarks',
    'col.history': 'History',
    'col.open_tabs': 'Open tabs',
    'col.live_tabs': 'Live tabs',
    'col.tab_groups': 'Tab groups',
    'col.sessions': 'Sessions',
    'col.extensions': 'Extensions',
    'col.extension_settings': 'Extension settings',
    'col.reading_list': 'Reading list',
    'col.settings': 'Settings',
    'col.privacySettings': 'Privacy settings',

    // Tables
    'table.title': 'Title',
    'table.url': 'URL',
    'table.device': 'Device',
    'table.time': 'Time',
    'table.label': 'Label',
    'table.size': 'Size',
    'table.enabled': 'Enabled',
    'table.extension': 'Extension',
    'table.version': 'Version',
    'table.setting': 'Setting',
    'table.value': 'Value',
    'table.control': 'Control',
    'table.actions': 'Actions',

    // History
    'history.lead': 'Browsing history from all devices is decrypted from encrypted records and searched here. New visits are uploaded automatically; you can also upload existing history manually.',
    'placeholder.historySearch': 'Search title or URL…',
    'history.allDevices': 'All devices',
    'history.backfill7': 'Upload last 7 days',
    'history.backfill90': 'Upload last 90 days',
    'history.summary': '{results} results · {archive} records in archive · {pending} pending upload',
    'history.empty': 'No results. Use "Upload last 7 days" to add existing browser history to the archive.',
    'history.scanning': 'Scanning history…',

    // Open tabs & live
    'tabs.lead': "Other devices' open tabs (periodic snapshot) and the live tab mirror (real-time window mirroring).",
    'tabs.publishOpen': 'Publish open tabs now',
    'tabs.publishLive': 'Publish live tabs now',
    'tabs.closeMirrors': 'Close mirror windows',
    'tabs.hint': "The live mirror mirrors this device's focused window in a separate window on other devices. Mirror windows are not published (no loops).",
    'tabs.otherOpen': "Other devices' open tabs",
    'tabs.liveTabs': 'Live tabs',
    'tabs.noOpen': 'No open tab snapshot from other devices.',
    'tabs.noLive': 'No live tab data. The live mirror must be enabled on the other device.',
    'tabs.tabCountMeta': '{count} tabs · {time}',

    // Sessions
    'sessions.title': 'Sessions & Snapshots',
    'sessions.lead': "Snapshot of open windows/tab groups. Restore another device's latest session or manage saved session versions.",
    'sessions.saveTitle': "Save this device's session",
    'placeholder.sessionLabel': 'Session name (e.g. Evening work)',
    'sessions.saveBtn': 'Save session',
    'sessions.currentTitle': "Other devices' current sessions",
    'sessions.versionsTitle': 'Saved session versions',
    'sessions.noCurrent': 'No current session info from other devices.',
    'sessions.windowsMeta': '{windows} windows · {tabs} tabs · {time}',

    // Extensions
    'ext.lead': 'The extension list and enabled/disabled state sync across devices. Missing extensions on this device can be installed directly via the CRX install prompt (or the store page as fallback), individually or in bulk.',
    'ext.missingTitle': 'Missing on this device (installed on other devices)',
    'ext.localTitle': 'Extensions on this device',
    'ext.remoteTitle': 'Extensions on other devices',
    'ext.noMissing': "No missing extensions on this device (or other devices' lists have not arrived yet).",
    'ext.installedOn': 'installed on {device}',
    'ext.noLocal': 'Could not get the extension list.',
    'ext.noRemote': 'No extension lists from other devices.',
    'ext.countMeta': '{count} extensions · {time}',
    'ext.thisBadge': 'this extension',
    'ext.installHint': 'Install opens the CRX prompt; if nothing happens, use Store page.',
    'ext.bulkInstall': 'Bulk install all missing',
    'ext.bulkCapHint': 'Bulk install opens the first {max} missing extensions (one tab each).',
    'ext.helperHint': 'Install the native helper (run the tweak script again) to back up and restore extension settings automatically.',
    'ext.helperReady': 'Native helper ready · v{version} · {os}/{arch} · profile: {profile}',
    'ext.backupBtn': 'Back up settings',
    'ext.backupAllBtn': "Back up all extensions' settings",

    // Extension settings bundles
    'extsettings.lead': "The browser does not let extensions read other extensions' internal storage directly. Heliumyncer carries its own settings automatically. With the native helper, each extension's settings are exported as a zip bundle, encrypted and carried to other devices; restores are staged and applied when Helium closes. Manual JSON/text bundles still work as a fallback, and all bundles are end-to-end encrypted and can be stored in versions.",
    'extsettings.helperTitle': 'Native helper',
    'extsettings.helperUnavailable': 'Native helper not found. Run the tweak script again to install it; automatic extension settings backup/restore then becomes available. Manual bundles below still work.',
    'extsettings.helperReady': 'Native helper ready · v{version} · {os}/{arch} · profile: {profile}',
    'extsettings.helperChecking': 'Checking native helper…',
    'extsettings.pendingNone': 'No pending applies.',
    'extsettings.pendingExts': 'Pending apply on Helium exit: {ids}',
    'extsettings.pendingPrefs': 'Pending apply on Helium exit: profile settings',
    'extsettings.pendingBoth': 'Pending apply on Helium exit: {ids} · profile settings',
    'extsettings.clearPending': 'Clear pending',
    'extsettings.pendingCleared': 'Pending applies cleared.',
    'extsettings.restoreNeedsHelper': 'Restore to this device requires the native helper (run the tweak script again).',
    'extsettings.restoreBtn': 'Restore to this device',
    'extsettings.zipBadge': 'zip',
    'extsettings.restoring': 'Staging restore…',
    'extsettings.restoreStaged': 'Restore staged — it applies automatically when Helium closes; restart Helium to load restored settings.',
    'extsettings.notZipBundle': 'This bundle is not a zip backup.',
    'extsettings.helperBackupLabel': 'Native helper backup',
    'extsettings.backupProgress': 'Exporting settings: {name}…',
    'extsettings.backupUploading': 'Encrypting and uploading: {name}…',
    'extsettings.backupAllProgress': 'Backing up {done}/{total}: {name}…',
    'extsettings.noStorage': 'This extension has no stored settings yet.',
    'extsettings.uploadTitle': 'Upload extension settings bundle',
    'field.extension': 'Extension',
    'field.label': 'Label',
    'placeholder.extSettingsLabel': 'e.g. uBO settings',
    'field.extName': 'Extension name (display)',
    'placeholder.extName': 'Extension name',
    'field.chooseFile': 'Choose file (.json, .txt, .js, .css…)',
    'field.orPaste': 'or paste the content',
    'extsettings.uploadBtn': 'Upload encrypted settings bundle',
    'extsettings.syncedTitle': 'Synced settings bundles',
    'extsettings.noBundles': 'No settings bundles yet.',
    'extsettings.encrypting': 'Encrypting and uploading…',

    // Reading list
    'reading.lead': "Chromium's Reading List (chrome.readingList) entries are synced bidirectionally.",
    'reading.publishBtn': 'Publish reading list now',
    'reading.thisDevice': 'This device',
    'reading.remoteTitle': 'Other devices (last sync)',
    'reading.noApi': 'chrome.readingList API is not available in this browser.',
    'reading.statusLocal': '{count} local entries',
    'reading.statusRemote': '{count} remote entries ({device})',
    'reading.statusNoRemote': 'no remote entries',
    'reading.emptyLocal': 'Reading list is empty.',
    'reading.noApiShort': 'No API.',
    'reading.emptyRemote': 'No remote reading list.',
    'reading.read': 'read',
    'reading.unread': 'unread',

    // Browser settings / privacy
    'settings.lead': 'Browser privacy settings accessible to extensions (chrome.privacy) and Heliumyncer preferences are synced. With the native helper, profile-level settings (homepage, startup pages, download folder, save prompt) are also read, staged and synced. Without the helper, chrome.privacy sync still works.',
    'settings.pushBtn': 'Publish privacy settings now',
    'settings.localTitle': 'Supported privacy settings on this device',
    'settings.noSettings': 'Could not read supported privacy settings.',
    'settings.remoteInfo': 'Remote last sync: {device} · {time} · {keys} privacy settings ({applied} applied)',
    'settings.noRemoteData': 'No remote settings data.',
    'settings.profileTitle': 'Browser profile settings (native helper)',
    'settings.profileHelperHint': 'Run the tweak script again to install the native helper; then profile-level settings (homepage, startup, download folder) can be synced. chrome.privacy sync still works.',
    'settings.profileHelperReady': 'Native helper ready · v{version} · profile: {profile}',
    'settings.homepage': 'Homepage URL',
    'settings.homepageIsNewTab': 'Homepage is new tab',
    'settings.showHomeButton': 'Show Home button',
    'settings.restoreOnStartup': 'On startup',
    'settings.restoreLastSession': 'Restore last session',
    'settings.restoreOpenUrls': 'Open specific pages',
    'settings.restoreNewTab': 'Open new tab',
    'settings.startupUrls': 'Startup URLs (one per line)',
    'settings.downloadDir': 'Download folder',
    'settings.promptForDownload': 'Ask where to save each file',
    'settings.saveSyncBtn': 'Save & sync',
    'settings.profileNote': 'Applied when Helium closes; synced to other devices.',
    'settings.profileLoading': 'Loading profile settings…',
    'settings.profileSaving': 'Saving and staging…',
    'settings.profileSaved': 'Saved and staged; applies when Helium closes. Sync triggered.',
    'settings.profileSavedSyncError': 'Saved and staged; sync failed: {error}',

    // Versions
    'versions.title': 'Versions & Restore',
    'versions.lead': 'Encrypted snapshots of collections such as bookmarks, settings, reading list, sessions, and extension list/settings. Restoring a version changes local data and records it as a new change on the server.',
    'field.collection': 'Collection',
    'placeholder.versionLabel': 'e.g. Before cleanup',
    'versions.saveBtn': 'Save version',
    'versions.emptySessions': 'No saved session versions.',
    'versions.emptyCollection': 'No versions for this collection.',
    'versions.creating': 'Creating version…',

    // Devices
    'devices.title': 'Devices & Post-Quantum Pairing',
    'devices.lead': "Devices linked to your account. Each device has X25519 + ML-KEM-768 (hybrid, post-quantum ready) identity keys. \"PQ Pair\" wraps this device's Account Data Key (ADK) to the target device's hybrid public keys; the target device opens the envelopes and verifies the ADK match.",
    'devices.pqFingerprintTitle': "This device's PQ fingerprint",
    'devices.noList': 'Could not get the device list.',
    'devices.pqPairedBadge': 'PQ paired',
    'devices.meta': '{platform} · ID {id} · last seen {time}',
    'devices.pqFingerprintLabel': 'PQ fingerprint: {fp}',
    'devices.pairedAt': 'paired {time}',
    'devices.ownPq': 'Alg: {alg} · Fingerprint: {fp}<br>X25519 public key: {x25519}<br>ML-KEM-768 public key (1184 B): {mlkem}…',
    'devices.noOwnPq': 'No PQ info for this device.',

    // About
    'about.version': 'Extension version',
    'about.extensionId': 'Extension ID',
    'about.serverVersion': 'Server version',
    'about.protocol': 'Protocol',
    'about.pq': 'Post-Quantum',
    'about.updateUrl': 'Update URL',
    'about.serverVersionValue': '{version} · protocol {protocol}',
    'about.securityTitle': 'Security model',
    'about.security1': 'Password → PBKDF2-SHA256 (600,000 iterations, random salt per account) → auth and password-wrap keys via HKDF.',
    'about.security2': 'Every account has a random 32-byte <b>Account Data Key (ADK)</b>; all collection data is encrypted on-device with AES-256-GCM keys derived from the ADK.',
    'about.security3': 'The server never sees the ADK, the password, or plaintext data; it only stores encrypted records, ciphertext snapshots and opaque envelopes.',
    'about.security4': 'Device pairing envelopes use a <b>hybrid X25519 + ML-KEM-768</b> shared secret + AES-256-GCM (post-quantum ready).',
    'about.security5': 'Symmetric AES-256-GCM is considered post-quantum secure against "store-now-decrypt-later" attacks.',
    'about.scopeTitle': 'Scope notes',
    'about.scope1': 'Passwords/autofill and cookies are not available in Chromium extension APIs; out of scope.',
    'about.scope2': 'History: other devices\' visits appear in the archive with their real timestamp; only the last 7 days can be added to the browser\'s own history (the API records them as "visited now").',
    'about.scope3': "Extension settings: our own settings are automatic; with the native helper, other extensions' settings are backed up/restored as encrypted zip bundles (applied when Helium exits). Manual JSON/text bundle upload/download still works.",
    'about.scope4': 'Settings: chrome.privacy + Heliumyncer preferences; with the native helper, profile-level settings (homepage, startup, download folder) are synced as optional profilePrefs.',
    'about.scope5': 'Extension install: missing extensions open the CRX install prompt directly (Helium tweak flag); the store page is the fallback, with bulk install capped at 10 tabs.',

    // Toasts / confirmations
    'toast.prefSaved': 'Preference saved.',
    'toast.published': 'Published: {collection}',
    'toast.collectionPublished': '{collection} published.',
    'toast.windowsRestored': '{count} windows restored.',
    'toast.storeOpened': 'Store page opened: {name}',
    'toast.installOpened': 'Install prompt opened: {name}',
    'toast.bulkInstallOpened': 'Opened {count} of {total} missing extensions (one tab each).',
    'toast.extBackupDone': 'Settings backed up: {name}',
    'toast.extBackupAllDone': 'Extension settings backup: {ok} backed up, {failed} failed.',
    'toast.extensionStateUpdated': 'Extension state updated.',
    'toast.pqEnvelopeSent': 'PQ envelope sent. The other device will verify it on its next sync.',
    'toast.deviceRevoked': 'Device removed.',
    'toast.loggedIn': 'Signed in, initial sync started.',
    'toast.registered': 'Account created, initial sync started.',
    'toast.loggedOut': 'Signed out.',
    'toast.passwordChanged': 'Password changed. Other devices need to sign in again.',
    'toast.paused': 'Paused.',
    'toast.resumed': 'Resumed.',
    'toast.synced': 'Synced.',
    'toast.historyBackfilled': '{added} new records added to the archive; {pending} records pending upload.',
    'toast.mirrorsClosed': 'Mirror windows closed.',
    'toast.sessionSaved': 'Session saved.',
    'toast.bundleUploaded': 'Settings bundle uploaded.',
    'toast.tabSent': 'Tab sent.',
    'toast.syncComplete': 'Sync complete.',
    'toast.restoring': 'Restoring…',
    'toast.versionRestored': 'Version restored.',
    'toast.versionDeleted': 'Version deleted.',
    'toast.versionSaved': 'Version saved.',
    'confirm.restoreVersion': 'This version will be restored. Continue?',
    'confirm.deleteVersion': 'Delete this version?',
    'confirm.logout': 'Sign out? The local cache is cleared; encrypted data on the server remains.',
    'confirm.revokeDevice': "Remove this device's session?",

    // Errors
    'err.noBackgroundResponse': 'No response from background',
    'err.operationFailed': 'Operation failed',
    'err.noResponse': 'No response',
    'err.error': 'Error',
    'err.noServer': 'Server address is not set',
    'err.network': 'Could not reach the server: {reason}',
    'err.serverStatus': 'Server error ({status})',
    'err.serverRequired': 'Server address is required',
    'err.serverInvalid': 'Invalid server address: {value}',
    'err.serverScheme': 'Server address must be http:// or https://',
    'err.notHeliumyncer': 'This address is not a Heliumyncer server',
    'err.usernameInvalid': 'Username must be 3-32 characters (a-z, 0-9, _ . -)',
    'err.passwordMin': 'Password must be at least 8 characters',
    'err.registrationClosed': 'Registration is closed on this server',
    'err.inviteRequired': 'Invite code is required',
    'err.unwrapFailed': 'Could not decrypt the password (wrong password or corrupt key bundle)',
    'err.notConnected': 'Not connected',
    'err.keySizeMismatch': 'key size mismatch',
    'err.adkMismatch': 'ADK mismatch',
    'err.sendTabDisabled': 'Send tab is disabled',
    'err.targetDeviceMissing': 'No target device selected',
    'err.noValidTab': 'No valid http(s) tab',
    'err.chooseAnotherDevice': 'Choose another device',
    'err.targetDeviceNotFound': 'Target device not found',
    'err.invalidBookmarks': 'Invalid bookmarks data',
    'err.bookmarkRootNotFound': 'Bookmark root not found',
    'err.invalidPwWrap': 'Invalid password bundle (pwWrap)',
    'err.recordTooShort': 'Encrypted record is too short',
    'err.unsupportedPqAlg': 'Unsupported PQ envelope algorithm',
    'err.versionBuildFailed': 'Could not create a version for this collection: {collection}',
    'err.extIdRequired': 'Extension ID is required',
    'err.settingsEmpty': 'Settings content is empty',
    'err.installUrlNotFound': 'No install URL found for this extension',
    'err.invalidSessionData': 'Invalid session data',
    'err.collectionRequired': 'collection is required',
    'err.unknownMessage': 'Unknown message: {type}',
    'err.devicesLoad': 'Could not get devices',
    'err.remoteTabsLoad': 'Could not get remote tabs',
    'err.nativeUnavailable': 'Native helper is not available. Run the tweak script again to install it.',
    'err.nativeTimeout': 'Native helper did not respond in time.',
    'err.nativeFailed': 'Native helper error: {error}',
    'err.bundleTooLarge': 'Settings bundle is too large (encrypted entry limit {limit}).',

    // Restore results
    'restore.bookmarks': 'Bookmarks restored.',
    'restore.settings': 'Settings restored ({count} settings applied).',
    'restore.readingList': 'Reading list restored ({count} changes).',
    'restore.windows': '{count} windows restored.',
    'restore.extensionSettings': '{count} extension settings bundles restored.',
    'restore.tabGroups': '{count} tab groups restored.',
    'restore.extensions': 'Extension list version read (local extensions were not changed).',
    'restore.tabs': '{count} tabs restored.',
    'restore.history': '{count} history records restored.',
    'restore.default': 'Version restored.',

    // Server error codes
    'server.invalid_credentials': 'Invalid username or password',
    'server.rate_limited': 'Too many failed sign-in attempts; try again later',
    'server.unauthorized': 'Unauthorized',
    'server.device_revoked': 'Device was revoked',
    'server.user_not_found': 'No such user',
    'server.device_not_found': 'Device not found',
    'server.invalid_username': 'Username must be 3-32 chars [a-z0-9_.-]',
    'server.invalid_invite': 'Invalid invite code',
    'server.bad_json': 'Invalid request',
    'server.invalid_device': 'Invalid device',

    // Notifications & context menu
    'menu.sendTab': 'Heliumyncer: send this tab to another device',
    'notify.noTarget': 'No other device to send to.',
    'notify.tabSent': 'Tab sent: {device}',
    'notify.tabOpened': 'Tab opened: {title}',

    // Popup
    'popup.loading': 'loading…',
    'popup.statusTitle': 'status',
    'popup.notConnected': 'You are not connected to a Heliumyncer server yet.',
    'popup.connectOpenSettings': 'Connect / Open settings',
    'popup.settingsBtn': 'Settings',
    'popup.liveMirror': 'Live tab mirror',
    'popup.liveMirrorHint': "When on, this window's tabs are mirrored in real time on other devices.",
    'popup.sendTab': 'Send tab',
    'popup.sendTabHint': 'Open the active tab on another device.',
    'popup.sendTabBtn': 'Send tab',
    'popup.otherTabs': "Other devices' tabs",
    'popup.allSettings': 'All settings',
    'popup.historySearch': 'History search',
    'popup.noDevices': 'No other devices. Sign in on another computer with the same server.',
    'popup.lastSeen': 'last seen {time}',
    'popup.noRemoteTabs': 'No open tab info from other devices.',
    'popup.tabsMeta': '{device} · {count} tabs · {time}',
  },

  tr: {
    // Language selector
    'lang.label': 'Dil',
    'lang.en': 'English',
    'lang.tr': 'Türkçe',

    // Navigation / titles
    'title.options': 'Heliumyncer — Ayarlar',
    'nav.overview': 'Genel',
    'nav.connect': 'Bağlantı & Hesap',
    'nav.syncSection': 'Senkronizasyon',
    'nav.sync': 'Kapsam & Tercihler',
    'nav.history': 'Geçmiş',
    'nav.tabs': 'Açık Sekmeler & Canlı',
    'nav.sessions': 'Oturumlar',
    'nav.extensions': 'Eklentiler',
    'nav.extsettings': 'Eklenti Ayarları',
    'nav.reading': 'Okuma Listesi',
    'nav.settings': 'Ayarlar',
    'nav.versions': 'Sürümler',
    'nav.securitySection': 'Güvenlik',
    'nav.devices': 'Cihazlar & PQ',
    'nav.about': 'Hakkında',

    // Generic
    'status.notConnected': 'bağlı değil',
    'status.connected': 'Bağlı',
    'status.paused': 'Duraklatıldı',
    'status.error': 'Hata',
    'status.syncing': 'Senkronize ediliyor…',
    'status.ready': 'Hazır · bağlı',
    'action.syncNow': 'Şimdi Senkronize Et',
    'action.pause': 'Duraklat',
    'action.resume': 'Devam Et',
    'action.refresh': 'Yenile',
    'action.search': 'Ara',
    'action.logout': 'Çıkış Yap',
    'action.checkServer': 'Sunucuyu Kontrol Et',
    'action.restore': 'Geri Yükle',
    'action.delete': 'Sil',
    'action.install': 'Kur',
    'action.storePage': 'Mağaza sayfası',
    'action.reload': 'Yeniden Yükle',
    'action.download': 'İndir',
    'action.restoreSession': 'Oturumu Geri Yükle',
    'action.pqPair': 'PQ Eşleştir',
    'action.revokeDevice': 'Cihazı Kaldır',
    'label.thisDevice': 'bu cihaz',
    'label.device': 'Cihaz',
    'label.group': 'grup',
    'label.pinned': 'pin',
    'label.untagged': '(etiketsiz)',
    'label.session': 'Oturum',
    'label.manualVersion': 'Manuel sürüm',
    'label.autoBackup': 'Otomatik yedek',
    'label.disabledSuffix': '(kapalı)',

    // Time
    'time.never': 'hiç',
    'time.justNow': 'az önce',
    'time.minutesAgo': '{n} dk önce',
    'time.hoursAgo': '{n} sa önce',
    'time.daysAgo': '{n} gün önce',

    // Connection & account
    'connect.lead': 'Heliumyncer kendi sunucunda çalışır. Şifren cihazdan çıkmaz: veriler AES-256-GCM ile şifrelenir, sunucu yalnızca ciphertext görür.',
    'connect.connectedAccount': 'Bağlı hesap',
    'field.server': 'Sunucu',
    'field.user': 'Kullanıcı',
    'field.device': 'Cihaz',
    'field.deviceId': 'Cihaz ID',
    'connect.changePassword': 'Şifre değiştir',
    'placeholder.newPassword': 'Yeni şifre (en az 8 karakter)',
    'connect.changePasswordBtn': 'Şifreyi Değiştir',
    'connect.changePasswordHint': 'Şifre değişince veriler aynı kalır; yalnızca anahtar paketi yeni şifreyle sarılır ve diğer cihazların oturumu kapanır.',
    'connect.connectServer': 'Sunucuya bağlan',
    'field.serverAddress': 'Sunucu adresi',
    'auth.login': 'Giriş Yap',
    'auth.register': 'Hesap Oluştur',
    'field.username': 'Kullanıcı adı',
    'field.password': 'Şifre',
    'field.deviceName': 'Cihaz adı',
    'placeholder.username': 'kullanici',
    'placeholder.deviceName': 'Ev PC',
    'placeholder.minPassword': 'en az 8 karakter',
    'field.inviteCode': 'Davet kodu',
    'connect.inviteHint': 'Davet kodu sunucu loglarındadır: <code>docker logs helium-syncer</code> veya <code>helium-syncer invite</code>.',
    'auth.checkingServer': 'Kontrol ediliyor…',
    'auth.serverInfoOk': 'OK · {service} v{version} · kayıt: {registration} · PQ: {kem}',
    'auth.connecting': 'Bağlanıyor…',
    'auth.connected': 'Bağlandı.',
    'registration.invite': 'davet',
    'registration.open': 'açık',
    'registration.closed': 'kapalı',
    'sidebar.serverVersion': 'sunucu v{version}',

    // Overview
    'overview.lead': 'Senkronizasyon durumu ve özet.',
    'overview.quickAccess': 'Hızlı erişim',
    'overview.quickHistory': 'Geçmiş araması',
    'overview.quickTabs': 'Açık sekmeler',
    'overview.quickExtensions': 'Eksik eklentiler',
    'overview.quickVersions': 'Sürümler',
    'overview.stats.status': 'Durum',
    'overview.stats.lastSync': 'Son senkron',
    'overview.stats.thisDevice': 'Bu cihaz',
    'overview.stats.server': 'Sunucu',
    'overview.stats.bookmarks': 'Yer imleri',
    'overview.stats.bookmarksValue': '{urls} URL · {folders} klasör',
    'overview.stats.historyArchive': 'Geçmiş arşivi',
    'overview.stats.records': '{count} kayıt',
    'overview.stats.pendingUpload': '{count} yüklenecek',
    'overview.stats.localExtensions': 'Bu cihazdaki eklenti',
    'overview.stats.remoteTabs': 'Uzak cihaz sekmeleri',
    'overview.stats.remoteTabsValue': '{devices} cihaz · {live} canlı',
    'overview.stats.remoteExtensions': 'Uzak eklenti listeleri',
    'overview.stats.devicesCount': '{count} cihaz',
    'overview.stats.versions': 'Sürümler',
    'overview.stats.encryptedSnapshot': 'şifreli snapshot',
    'overview.stats.encryption': 'Şifreleme',
    'overview.stats.encryptionValue': 'E2EE · AES-256-GCM · PQ-ready (X25519+ML-KEM-768)',
    'overview.decryptError': 'Son şifre çözme hatası: #{seq} ({collection}) — {message}',
    'overview.envelopeError': 'Son PQ zarf hatası: {message}',
    'overview.readingListLastSync': 'Okuma listesi son senkron: {device} · {time}',

    // Scope & preferences
    'sync.lead': 'Hangi verilerin senkronize edileceğini seç. Kapatılan koleksiyonlar yerel olarak değişmez.',
    'field.liveMode': 'Canlı sekme modu',
    'liveMode.all': 'Tüm sekmeler',
    'liveMode.pinnedGrouped': 'Sadece sabitlenmiş + gruplu sekmeler',
    'liveMode.pinnedGroupedShort': 'sabit+gruplu',
    'liveMode.off': 'kapalı',
    'sync.publishNow': 'Şimdi yayınla',
    'sync.publishHint': 'Bir koleksiyonun güncel halini hemen sunucuya gönder.',
    'pref.bookmarks.label': 'Bookmarks',
    'pref.bookmarks.desc': 'Yer imi ağacı; ilk senkronda eşleşenler birleştirilir, çakışmada ikisi de korunur.',
    'pref.history.label': 'Geçmiş',
    'pref.history.desc': 'Yeni ziyaretler + aranabilir geçmiş arşivi; diğer cihazların ziyaretleri gerçek zaman damgasıyla arşivde.',
    'pref.openTabs.label': 'Açık sekmeler (liste)',
    'pref.openTabs.desc': 'Diğer cihazların açık sekmeleri periyodik anlık görüntüyle listelenir.',
    'pref.sendTab.label': 'Sekme gönderme',
    'pref.sendTab.desc': 'Aktif sekmeyi diğer cihazda açma (inbox üzerinden).',
    'pref.liveTabs.label': 'Canlı sekme aynası',
    'pref.liveTabs.desc': 'Odaklı pencerenin sekmeleri diğer cihazlarda gerçek zamanlı ayrı bir pencerede aynalanır.',
    'pref.tabGroups.label': 'Tab grupları',
    'pref.tabGroups.desc': 'Sekme gruplarının başlık, renk ve durum bilgisi.',
    'pref.sessions.label': 'Oturumlar / snapshot',
    'pref.sessions.desc': 'Açık pencerelerin anlık görüntüsü; diğer cihazda geri yüklenebilir.',
    'pref.extensions.label': 'Eklenti listesi + durum',
    'pref.extensions.desc': 'Kurulu eklentiler ve açık/kapalı durumları.',
    'pref.extensionSettings.label': 'Eklenti ayarları',
    'pref.extensionSettings.desc': 'Kendi ayarlarımız + diğer eklentiler için şifreli ayar paketleri.',
    'pref.readingList.label': 'Okuma listesi',
    'pref.readingList.desc': 'Chromium Okuma Listesi girişleri iki yönlü.',
    'pref.settings.label': 'Ayarlar',
    'pref.settings.desc': 'chrome.privacy ile erişilebilen desteklenen tarayıcı ayarları + Heliumyncer tercihleri.',
    'pref.versions.label': 'Sürüm / geri yükleme',
    'pref.versions.desc': 'Otomatik ve manuel şifreli anlık görüntüler; geri yükleme.',

    // Collections
    'col.bookmarks': 'Bookmarks',
    'col.history': 'Geçmiş',
    'col.open_tabs': 'Açık sekmeler',
    'col.live_tabs': 'Canlı sekmeler',
    'col.tab_groups': 'Tab grupları',
    'col.sessions': 'Oturumlar',
    'col.extensions': 'Eklentiler',
    'col.extension_settings': 'Eklenti ayarları',
    'col.reading_list': 'Okuma listesi',
    'col.settings': 'Ayarlar',
    'col.privacySettings': 'Gizlilik ayarları',

    // Tables
    'table.title': 'Başlık',
    'table.url': 'URL',
    'table.device': 'Cihaz',
    'table.time': 'Zaman',
    'table.label': 'Etiket',
    'table.size': 'Boyut',
    'table.enabled': 'Açık',
    'table.extension': 'Eklenti',
    'table.version': 'Sürüm',
    'table.setting': 'Ayar',
    'table.value': 'Değer',
    'table.control': 'Kontrol',
    'table.actions': 'İşlemler',

    // History
    'history.lead': 'Tüm cihazların gezinti geçmişi şifreli kayıtlardan çıkarılır ve burada aranır. Yeni ziyaretler otomatik yüklenir; mevcut geçmişi elle de yükleyebilirsin.',
    'placeholder.historySearch': 'Başlık veya URL ara…',
    'history.allDevices': 'Tüm cihazlar',
    'history.backfill7': 'Son 7 günü yükle',
    'history.backfill90': 'Son 90 günü yükle',
    'history.summary': '{results} sonuç · arşivde {archive} kayıt · {pending} yüklenecek',
    'history.empty': 'Sonuç yok. "Son 7 günü yükle" ile mevcut tarayıcı geçmişini arşive ekleyebilirsin.',
    'history.scanning': 'Geçmiş taranıyor…',

    // Open tabs & live
    'tabs.lead': 'Diğer cihazların açık sekmeleri (periyodik anlık görüntü) ve canlı sekme aynası (gerçek zamanlı pencere aynalama).',
    'tabs.publishOpen': 'Açık sekmeleri şimdi yayınla',
    'tabs.publishLive': 'Canlı sekmeleri şimdi yayınla',
    'tabs.closeMirrors': 'Ayna pencerelerini kapat',
    'tabs.hint': 'Canlı ayna, bu cihazın odaklı penceresini diğer cihazlarda ayrı bir pencerede yansıtır. Ayna pencereleri yayınlanmaz (döngü oluşmaz).',
    'tabs.otherOpen': 'Diğer cihazların açık sekmeleri',
    'tabs.liveTabs': 'Canlı sekmeler',
    'tabs.noOpen': 'Diğer cihazlardan açık sekme anlık görüntüsü yok.',
    'tabs.noLive': 'Canlı sekme verisi yok. Karşı cihazda canlı ayna açık olmalı.',
    'tabs.tabCountMeta': '{count} sekme · {time}',

    // Sessions
    'sessions.title': 'Oturumlar & Snapshot',
    'sessions.lead': 'Açık pencerelerin/tab gruplarının anlık görüntüsü. Diğer cihazın son oturumunu geri yükle veya kayıtlı oturum sürümlerini yönet.',
    'sessions.saveTitle': 'Bu cihazın oturumunu kaydet',
    'placeholder.sessionLabel': 'Oturum adı (ör. Akşam çalışması)',
    'sessions.saveBtn': 'Oturumu Kaydet',
    'sessions.currentTitle': 'Diğer cihazların güncel oturumları',
    'sessions.versionsTitle': 'Kayıtlı oturum sürümleri',
    'sessions.noCurrent': 'Diğer cihazlardan güncel oturum bilgisi yok.',
    'sessions.windowsMeta': '{windows} pencere · {tabs} sekme · {time}',

    // Extensions
    'ext.lead': 'Eklenti listesi ve açık/kapalı durumu cihazlar arasında senkronize edilir. Bu cihazda eksik olan eklentiler CRX kurulum istemiyle doğrudan (veya yedek olarak mağaza sayfasından) tek tek ya da toplu kurulabilir.',
    'ext.missingTitle': 'Bu cihazda eksik (diğer cihazlarda kurulu)',
    'ext.localTitle': 'Bu cihazdaki eklentiler',
    'ext.remoteTitle': 'Diğer cihazlardaki eklentiler',
    'ext.noMissing': 'Bu cihazda eksik eklenti yok (veya henüz diğer cihaz listesi gelmedi).',
    'ext.installedOn': '{device} cihazında kurulu',
    'ext.noLocal': 'Eklenti listesi alınamadı.',
    'ext.noRemote': 'Diğer cihazlardan eklenti listesi yok.',
    'ext.countMeta': '{count} eklenti · {time}',
    'ext.thisBadge': 'bu eklenti',
    'ext.installHint': 'Kur, CRX kurulum istemini açar; bir şey olmazsa Mağaza sayfasını kullan.',
    'ext.bulkInstall': 'Eksiklerin tümünü toplu kur',
    'ext.bulkCapHint': 'Toplu kurulum ilk {max} eksik eklentiyi açar (her biri ayrı sekme).',
    'ext.helperHint': 'Eklenti ayarlarını otomatik yedeklemek ve geri yüklemek için yerel yardımcıyı kur (tweak betiğini yeniden çalıştır).',
    'ext.helperReady': 'Yerel yardımcı hazır · v{version} · {os}/{arch} · profil: {profile}',
    'ext.backupBtn': 'Ayarları yedekle',
    'ext.backupAllBtn': 'Tüm eklentilerin ayarlarını yedekle',

    // Extension settings bundles
    'extsettings.lead': 'Tarayıcı, diğer eklentilerin iç depolamasını doğrudan okumaya izin vermez. Heliumyncer kendi ayarlarını otomatik taşır. Yerel yardımcı ile her eklentinin ayarları zip paketi olarak dışa aktarılır, şifrelenir ve diğer cihazlara taşınır; geri yüklemeler hazırlanır ve Helium kapanınca uygulanır. JSON/metin ayar paketleri yedek olarak yine çalışır; tüm paketler uçtan uca şifrelenir ve sürümlerde saklanabilir.',
    'extsettings.helperTitle': 'Yerel yardımcı',
    'extsettings.helperUnavailable': 'Yerel yardımcı bulunamadı. Kurmak için tweak betiğini yeniden çalıştır; ardından otomatik eklenti ayarı yedekleme/geri yükleme kullanılabilir olur. Aşağıdaki manuel paketler yine çalışır.',
    'extsettings.helperReady': 'Yerel yardımcı hazır · v{version} · {os}/{arch} · profil: {profile}',
    'extsettings.helperChecking': 'Yerel yardımcı kontrol ediliyor…',
    'extsettings.pendingNone': 'Bekleyen uygulama yok.',
    'extsettings.pendingExts': 'Helium kapanınca uygulanacak: {ids}',
    'extsettings.pendingPrefs': 'Helium kapanınca uygulanacak: profil ayarları',
    'extsettings.pendingBoth': 'Helium kapanınca uygulanacak: {ids} · profil ayarları',
    'extsettings.clearPending': 'Bekleyenleri temizle',
    'extsettings.pendingCleared': 'Bekleyen uygulamalar temizlendi.',
    'extsettings.restoreNeedsHelper': 'Bu cihaza geri yükleme yerel yardımcı gerektirir (tweak betiğini yeniden çalıştır).',
    'extsettings.restoreBtn': 'Bu cihaza geri yükle',
    'extsettings.zipBadge': 'zip',
    'extsettings.restoring': 'Geri yükleme hazırlanıyor…',
    'extsettings.restoreStaged': 'Geri yükleme hazırlandı — Helium kapanınca otomatik uygulanır; geri yüklenen ayarlar için Helium’u yeniden başlat.',
    'extsettings.notZipBundle': 'Bu paket bir zip yedeği değil.',
    'extsettings.helperBackupLabel': 'Yerel yardımcı yedeği',
    'extsettings.backupProgress': 'Ayarlar dışa aktarılıyor: {name}…',
    'extsettings.backupUploading': 'Şifreleniyor ve yükleniyor: {name}…',
    'extsettings.backupAllProgress': 'Yedekleniyor {done}/{total}: {name}…',
    'extsettings.noStorage': 'Bu eklentinin henüz kayıtlı ayarı yok.',
    'extsettings.uploadTitle': 'Eklenti ayar paketi yükle',
    'field.extension': 'Eklenti',
    'field.label': 'Etiket',
    'placeholder.extSettingsLabel': 'ör. uBO ayarları',
    'field.extName': 'Eklenti adı (görünen)',
    'placeholder.extName': 'Eklenti adı',
    'field.chooseFile': 'Dosya seç (.json, .txt, .js, .css…)',
    'field.orPaste': 'veya içeriği yapıştır',
    'extsettings.uploadBtn': 'Şifreli Ayar Paketi Yükle',
    'extsettings.syncedTitle': 'Senkronize ayar paketleri',
    'extsettings.noBundles': 'Henüz ayar paketi yok.',
    'extsettings.encrypting': 'Şifreleniyor ve yükleniyor…',

    // Reading list
    'reading.lead': "Chromium'un Okuma Listesi (chrome.readingList) girişleri iki yönlü senkronize edilir.",
    'reading.publishBtn': 'Okuma listesini şimdi yayınla',
    'reading.thisDevice': 'Bu cihaz',
    'reading.remoteTitle': 'Diğer cihazlar (son senkron)',
    'reading.noApi': 'chrome.readingList API bu tarayıcıda yok.',
    'reading.statusLocal': '{count} yerel kayıt',
    'reading.statusRemote': '{count} uzak kayıt ({device})',
    'reading.statusNoRemote': 'uzak kayıt yok',
    'reading.emptyLocal': 'Okuma listesi boş.',
    'reading.noApiShort': 'API yok.',
    'reading.emptyRemote': 'Uzak okuma listesi yok.',
    'reading.read': 'okundu',
    'reading.unread': 'okunmadı',

    // Browser settings / privacy
    'settings.lead': 'Eklentinin erişebildiği tarayıcı gizlilik ayarları (chrome.privacy) ve Heliumyncer tercihleri senkronize edilir. Yerel yardımcı ile profil düzeyindeki ayarlar (ana sayfa, başlangıç sayfaları, indirme klasörü, kaydetme istemi) da okunur, hazırlanır ve senkronize edilir. Yardımcı yoksa chrome.privacy senkronizasyonu yine çalışır.',
    'settings.pushBtn': 'Gizlilik ayarlarını şimdi yayınla',
    'settings.localTitle': 'Bu cihazdaki desteklenen gizlilik ayarları',
    'settings.noSettings': 'Desteklenen gizlilik ayarı okunamadı.',
    'settings.remoteInfo': 'Uzak son senkron: {device} · {time} · {keys} gizlilik ayarı ({applied} uygulandı)',
    'settings.noRemoteData': 'Uzak ayar verisi yok.',
    'settings.profileTitle': 'Tarayıcı profil ayarları (yerel yardımcı)',
    'settings.profileHelperHint': 'Yerel yardımcıyı kurmak için tweak betiğini yeniden çalıştır; ardından profil düzeyindeki ayarlar (ana sayfa, başlangıç, indirme klasörü) senkronize edilebilir. chrome.privacy senkronizasyonu yine çalışır.',
    'settings.profileHelperReady': 'Yerel yardımcı hazır · v{version} · profil: {profile}',
    'settings.homepage': 'Ana sayfa URL',
    'settings.homepageIsNewTab': 'Ana sayfa yeni sekme',
    'settings.showHomeButton': 'Ana sayfa düğmesini göster',
    'settings.restoreOnStartup': 'Başlangıçta',
    'settings.restoreLastSession': 'Son oturumu geri yükle',
    'settings.restoreOpenUrls': 'Belirli sayfaları aç',
    'settings.restoreNewTab': 'Yeni sekme aç',
    'settings.startupUrls': 'Başlangıç URL listesi (her satıra bir tane)',
    'settings.downloadDir': 'İndirme klasörü',
    'settings.promptForDownload': 'Her dosyayı kaydetmeden önce sor',
    'settings.saveSyncBtn': 'Kaydet & senkronize et',
    'settings.profileNote': 'Helium kapanınca uygulanır; diğer cihazlara senkronize edilir.',
    'settings.profileLoading': 'Profil ayarları yükleniyor…',
    'settings.profileSaving': 'Kaydediliyor ve hazırlanıyor…',
    'settings.profileSaved': 'Kaydedildi ve hazırlandı; Helium kapanınca uygulanır. Senkron başlatıldı.',
    'settings.profileSavedSyncError': 'Kaydedildi ve hazırlandı; senkron başarısız: {error}',

    // Versions
    'versions.title': 'Sürümler & Geri Yükleme',
    'versions.lead': 'Bookmarks, ayarlar, okuma listesi, oturumlar, eklenti listesi/ayarları gibi koleksiyonların şifreli anlık görüntüleri. Bir sürümü geri yükleyince yerel veri değişir ve sunucuya yeni değişiklik olarak yazılır.',
    'field.collection': 'Koleksiyon',
    'placeholder.versionLabel': 'ör. Temizlik öncesi',
    'versions.saveBtn': 'Sürüm Kaydet',
    'versions.emptySessions': 'Kayıtlı oturum sürümü yok.',
    'versions.emptyCollection': 'Bu koleksiyon için sürüm yok.',
    'versions.creating': 'Sürüm oluşturuluyor…',

    // Devices
    'devices.title': 'Cihazlar & Post-Quantum Eşleştirme',
    'devices.lead': 'Hesabına bağlı cihazlar. Her cihazın X25519 + ML-KEM-768 (hybrid, post-quantum ready) kimlik anahtarları vardır. "PQ Eşleştir" ile bu cihazın hesap anahtarını (ADK) hedef cihazın hybrid açık anahtarlarına sarar; hedef cihaz zarfları açıp ADK eşleşmesini doğrular.',
    'devices.pqFingerprintTitle': "Bu cihazın PQ parmak izi",
    'devices.noList': 'Cihaz listesi alınamadı.',
    'devices.pqPairedBadge': 'PQ eşleşti',
    'devices.meta': '{platform} · ID {id} · son görülme {time}',
    'devices.pqFingerprintLabel': 'PQ parmak izi: {fp}',
    'devices.pairedAt': 'eşleşme {time}',
    'devices.ownPq': 'Alg: {alg} · Parmak izi: {fp}<br>X25519 açık anahtar: {x25519}<br>ML-KEM-768 açık anahtar (1184 B): {mlkem}…',
    'devices.noOwnPq': "Bu cihazın PQ bilgisi yok.",

    // About
    'about.version': 'Eklenti sürümü',
    'about.extensionId': 'Eklenti ID',
    'about.serverVersion': 'Sunucu sürümü',
    'about.protocol': 'Protokol',
    'about.pq': 'Post-Quantum',
    'about.updateUrl': 'Güncelleme adresi',
    'about.serverVersionValue': '{version} · protokol {protocol}',
    'about.securityTitle': 'Güvenlik modeli',
    'about.security1': 'Şifre → PBKDF2-SHA256 (600.000 tur, hesap başına rastgele salt) → HKDF ile kimlik doğrulama ve şifre-sarma anahtarları.',
    'about.security2': "Her hesapta rastgele 32 baytlık <b>Account Data Key (ADK)</b>; tüm koleksiyon verileri ADK'dan türetilen AES-256-GCM anahtarlarıyla cihazda şifrelenir.",
    'about.security3': "Sunucu ADK'yi, şifreyi veya düz veriyi görmez; yalnızca şifreli kayıtları, ciphertext anlık görüntüleri ve opak zarfları saklar.",
    'about.security4': 'Cihaz eşleştirme zarfları <b>hybrid X25519 + ML-KEM-768</b> ortak sırrı + AES-256-GCM kullanır (post-quantum ready).',
    'about.security5': 'Simetrik AES-256-GCM, "store-now-decrypt-later" saldırılarına karşı post-quantum güvenli kabul edilir.',
    'about.scopeTitle': 'Kapsam notları',
    'about.scope1': "Parola/autofill ve çerezler Chromium eklenti API'lerinde yoktur; kapsam dışıdır.",
    'about.scope2': 'Geçmiş: diğer cihazların ziyaretleri arşivde gerçek zaman damgasıyla görünür; tarayıcının kendi geçmişine yalnızca son 7 gün eklenebilir (API "şimdi ziyaret edilmiş" gibi kaydeder).',
    'about.scope3': 'Eklenti ayarları: kendi ayarlarımız otomatik; yerel yardımcı ile diğer eklentilerin ayarları şifreli zip paketleri olarak yedeklenir/geri yüklenir (Helium kapanınca uygulanır). Manuel JSON/metin paket yükleme/indirme yine çalışır.',
    'about.scope4': 'Ayarlar: chrome.privacy + Heliumyncer tercihleri; yerel yardımcı ile profil düzeyindeki ayarlar (ana sayfa, başlangıç, indirme klasörü) isteğe bağlı profilePrefs olarak senkronize edilir.',
    'about.scope5': 'Eklenti kurulumu: eksik eklentiler CRX kurulum istemini doğrudan açar (Helium tweak bayrağı); mağaza sayfası yedektir, toplu kurulum 10 sekmeyle sınırlıdır.',

    // Toasts / confirmations
    'toast.prefSaved': 'Tercih kaydedildi.',
    'toast.published': 'Yayınlandı: {collection}',
    'toast.collectionPublished': '{collection} yayınlandı.',
    'toast.windowsRestored': '{count} pencere geri yüklendi.',
    'toast.storeOpened': 'Mağaza sayfası açıldı: {name}',
    'toast.installOpened': 'Kurulum istemi açıldı: {name}',
    'toast.bulkInstallOpened': '{total} eksik eklentiden {count} tanesi açıldı (her biri ayrı sekme).',
    'toast.extBackupDone': 'Ayarlar yedeklendi: {name}',
    'toast.extBackupAllDone': 'Eklenti ayarı yedeği: {ok} başarılı, {failed} başarısız.',
    'toast.extensionStateUpdated': 'Eklenti durumu güncellendi.',
    'toast.pqEnvelopeSent': 'PQ zarfı gönderildi. Karşı cihaz bir sonraki senkronda doğrulayacak.',
    'toast.deviceRevoked': 'Cihaz kaldırıldı.',
    'toast.loggedIn': 'Giriş yapıldı, ilk senkron başlatıldı.',
    'toast.registered': 'Hesap oluşturuldu, ilk senkron başlatıldı.',
    'toast.loggedOut': 'Çıkış yapıldı.',
    'toast.passwordChanged': 'Şifre değiştirildi. Diğer cihazlarda yeniden giriş gerekir.',
    'toast.paused': 'Duraklatıldı.',
    'toast.resumed': 'Devam edildi.',
    'toast.synced': 'Senkronize edildi.',
    'toast.historyBackfilled': '{added} yeni kayıt arşive eklendi; {pending} kayıt yüklenmeyi bekliyor.',
    'toast.mirrorsClosed': 'Ayna pencereleri kapatıldı.',
    'toast.sessionSaved': 'Oturum kaydedildi.',
    'toast.bundleUploaded': 'Ayar paketi yüklendi.',
    'toast.tabSent': 'Sekme gönderildi.',
    'toast.syncComplete': 'Senkronizasyon tamamlandı.',
    'toast.restoring': 'Geri yükleniyor…',
    'toast.versionRestored': 'Sürüm geri yüklendi.',
    'toast.versionDeleted': 'Sürüm silindi.',
    'toast.versionSaved': 'Sürüm kaydedildi.',
    'confirm.restoreVersion': 'Bu sürüm geri yüklenecek. Devam edilsin mi?',
    'confirm.deleteVersion': 'Bu sürüm silinsin mi?',
    'confirm.logout': 'Çıkış yapılsın mı? Yerel önbellek temizlenir; sunucudaki şifreli veriler kalır.',
    'confirm.revokeDevice': 'Bu cihazın oturumu kaldırılsın mı?',

    // Errors
    'err.noBackgroundResponse': 'Arka plandan yanıt yok',
    'err.operationFailed': 'İşlem başarısız',
    'err.noResponse': 'Yanıt yok',
    'err.error': 'Hata',
    'err.noServer': 'Sunucu adresi ayarlanmamış',
    'err.network': 'Sunucuya ulaşılamadı: {reason}',
    'err.serverStatus': 'Sunucu hatası ({status})',
    'err.serverRequired': 'Sunucu adresi gerekli',
    'err.serverInvalid': 'Sunucu adresi geçersiz: {value}',
    'err.serverScheme': 'Sunucu adresi http:// veya https:// olmalı',
    'err.notHeliumyncer': 'Bu adres bir Heliumyncer sunucusu değil',
    'err.usernameInvalid': 'Kullanıcı adı 3-32 karakter olmalı (a-z, 0-9, _ . -)',
    'err.passwordMin': 'Şifre en az 8 karakter olmalı',
    'err.registrationClosed': 'Sunucuda kayıt kapalı',
    'err.inviteRequired': 'Davet kodu gerekli',
    'err.unwrapFailed': 'Şifre çözülemedi (yanlış şifre veya bozuk anahtar paketi)',
    'err.notConnected': 'Bağlı değil',
    'err.keySizeMismatch': 'anahtar boyutu uyuşmuyor',
    'err.adkMismatch': 'ADK eşleşmiyor',
    'err.sendTabDisabled': 'Sekme gönderme kapalı',
    'err.targetDeviceMissing': 'Hedef cihaz seçilmedi',
    'err.noValidTab': 'Geçerli bir http(s) sekmesi yok',
    'err.chooseAnotherDevice': 'Başka bir cihaz seç',
    'err.targetDeviceNotFound': 'Hedef cihaz bulunamadı',
    'err.invalidBookmarks': 'Bookmarks verisi geçersiz',
    'err.bookmarkRootNotFound': 'Yer imi kökü bulunamadı',
    'err.invalidPwWrap': 'Şifre paketi (pwWrap) geçersiz',
    'err.recordTooShort': 'Şifreli kayıt çok kısa',
    'err.unsupportedPqAlg': 'desteklenmeyen PQ zarf algoritması',
    'err.versionBuildFailed': 'Bu koleksiyon için sürüm oluşturulamadı: {collection}',
    'err.extIdRequired': 'Eklenti ID gerekli',
    'err.settingsEmpty': 'Ayar içeriği boş',
    'err.installUrlNotFound': 'Bu eklenti için kurulum adresi bulunamadı',
    'err.invalidSessionData': 'Oturum verisi geçersiz',
    'err.collectionRequired': 'collection gerekli',
    'err.unknownMessage': 'Bilinmeyen mesaj: {type}',
    'err.devicesLoad': 'Cihazlar alınamadı',
    'err.remoteTabsLoad': 'Uzak sekmeler alınamadı',
    'err.nativeUnavailable': 'Yerel yardımcı kullanılamıyor. Kurmak için tweak betiğini yeniden çalıştır.',
    'err.nativeTimeout': 'Yerel yardımcı zamanında yanıt vermedi.',
    'err.nativeFailed': 'Yerel yardımcı hatası: {error}',
    'err.bundleTooLarge': 'Ayar paketi çok büyük (şifreli kayıt sınırı {limit}).',

    // Restore results
    'restore.bookmarks': 'Yer imleri geri yüklendi.',
    'restore.settings': 'Ayarlar geri yüklendi ({count} ayar uygulandı).',
    'restore.readingList': 'Okuma listesi geri yüklendi ({count} değişiklik).',
    'restore.windows': '{count} pencere geri yüklendi.',
    'restore.extensionSettings': '{count} eklenti ayar paketi geri yüklendi.',
    'restore.tabGroups': '{count} sekme grubu geri yüklendi.',
    'restore.extensions': 'Eklenti listesi sürümü okundu (yerel eklentiler değiştirilmedi).',
    'restore.tabs': '{count} sekme geri yüklendi.',
    'restore.history': '{count} geçmiş kaydı geri yüklendi.',
    'restore.default': 'Sürüm geri yüklendi.',

    // Server error codes
    'server.invalid_credentials': 'Kullanıcı adı veya şifre hatalı',
    'server.rate_limited': 'Çok fazla başarısız giriş denemesi; daha sonra tekrar dene',
    'server.unauthorized': 'Yetkisiz',
    'server.device_revoked': 'Cihaz kaldırıldı',
    'server.user_not_found': 'Kullanıcı bulunamadı',
    'server.device_not_found': 'Cihaz bulunamadı',
    'server.invalid_username': 'Kullanıcı adı 3-32 karakter olmalı [a-z0-9_.-]',
    'server.invalid_invite': 'Davet kodu geçersiz',
    'server.bad_json': 'Geçersiz istek',
    'server.invalid_device': 'Geçersiz cihaz',

    // Notifications & context menu
    'menu.sendTab': 'Heliumyncer: bu sekmeyi diğer cihaza gönder',
    'notify.noTarget': 'Gönderilecek başka cihaz yok.',
    'notify.tabSent': 'Sekme gönderildi: {device}',
    'notify.tabOpened': 'Sekme açıldı: {title}',

    // Popup
    'popup.loading': 'yükleniyor…',
    'popup.statusTitle': 'durum',
    'popup.notConnected': 'Henüz bir Heliumyncer sunucusuna bağlı değilsin.',
    'popup.connectOpenSettings': 'Bağlan / Ayarları Aç',
    'popup.settingsBtn': 'Ayarlar',
    'popup.liveMirror': 'Canlı sekme aynası',
    'popup.liveMirrorHint': 'Açıkken bu pencerenin sekmeleri diğer cihazlarda gerçek zamanlı aynalanır.',
    'popup.sendTab': 'Sekme gönder',
    'popup.sendTabHint': 'Aktif sekmeyi diğer cihazda aç.',
    'popup.sendTabBtn': 'Sekme gönder',
    'popup.otherTabs': 'Diğer cihazların sekmeleri',
    'popup.allSettings': 'Tüm ayarlar',
    'popup.historySearch': 'Geçmiş araması',
    'popup.noDevices': 'Başka cihaz yok. Diğer bilgisayarda aynı sunucuya giriş yap.',
    'popup.lastSeen': 'son görülme {time}',
    'popup.noRemoteTabs': 'Diğer cihazlardan açık sekme bilgisi yok.',
    'popup.tabsMeta': '{device} · {count} sekme · {time}',
  },
};

let currentLang = null;
let initPromise = null;

export function isSupportedLang(lang) {
  return SUPPORTED_LANGS.includes(lang);
}

export function detectLang() {
  try {
    const nav = globalThis.navigator;
    const raw = (nav && (nav.language || (nav.languages && nav.languages[0]))) || '';
    return /^tr/i.test(String(raw)) ? 'tr' : DEFAULT_LANG;
  } catch {
    return DEFAULT_LANG;
  }
}

export function getLang() {
  return isSupportedLang(currentLang) ? currentLang : detectLang();
}

export function getLocale() {
  return getLang() === 'tr' ? 'tr-TR' : 'en-US';
}

// Updates the in-memory language without persisting it (used for storage sync).
export function setCachedLang(lang) {
  if (isSupportedLang(lang)) currentLang = lang;
}

async function readStoredLang() {
  try {
    if (globalThis.chrome && chrome.storage && chrome.storage.local) {
      const raw = await chrome.storage.local.get(LANG_KEY);
      const v = raw && raw[LANG_KEY];
      if (isSupportedLang(v)) return v;
    }
  } catch { /* storage unavailable (e.g. Node tests) */ }
  return '';
}

// Loads the stored language (or the browser-detected default) once and
// subscribes to language changes made in other extension pages.
export function initI18n() {
  if (!initPromise) {
    initPromise = (async () => {
      const stored = await readStoredLang();
      currentLang = stored || detectLang();
      try {
        if (globalThis.chrome && chrome.storage && chrome.storage.onChanged) {
          chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'local' || !changes[LANG_KEY]) return;
            const v = changes[LANG_KEY].newValue;
            if (isSupportedLang(v)) currentLang = v;
          });
        }
      } catch { /* ignore */ }
      return currentLang;
    })();
  }
  return initPromise;
}

export async function setLang(lang) {
  if (!isSupportedLang(lang)) lang = DEFAULT_LANG;
  currentLang = lang;
  try {
    if (globalThis.chrome && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ [LANG_KEY]: lang });
    }
  } catch { /* ignore */ }
  return lang;
}

export function hasKey(key) {
  return Object.prototype.hasOwnProperty.call(MESSAGES.en, key);
}

export function t(key, params = null) {
  const table = MESSAGES[getLang()] || MESSAGES.en;
  let s = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : MESSAGES.en[key];
  if (s === undefined) return key;
  if (params && typeof s === 'string') {
    s = s.replace(/\{(\w+)\}/g, (m, name) => (
      params[name] !== undefined && params[name] !== null ? String(params[name]) : m
    ));
  }
  return s;
}

// Creates an Error whose message is translated and whose translation key is
// preserved so stored errors can be re-translated after a language switch.
export function LError(key, params = null, code = '') {
  const err = new Error(t(key, params));
  err.i18nKey = key;
  if (params) err.i18nParams = params;
  if (code) err.code = code;
  return err;
}

export function collectionLabel(collection) {
  const key = 'col.' + collection;
  const val = t(key);
  return val === key ? String(collection) : val;
}

export function storedErrorText(obj) {
  if (!obj) return '';
  if (obj.i18nKey) {
    const val = t(obj.i18nKey, obj.i18nParams || null);
    if (val !== obj.i18nKey) return val;
  }
  return obj.message || String(obj);
}

export function statusErrorText(status) {
  if (!status) return '';
  return storedErrorText({
    i18nKey: status.lastErrorKey || '',
    i18nParams: status.lastErrorParams || null,
    message: status.lastError || '',
  });
}

// Applies translations to static HTML elements carrying data-i18n attributes.
export function applyStaticI18n(root = document) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  const lang = getLang();
  try {
    if (document.documentElement) document.documentElement.lang = lang;
  } catch { /* ignore */ }
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    const val = t(key);
    if (val !== key) el.textContent = val;
  });
  root.querySelectorAll('[data-i18n-html]').forEach((el) => {
    const key = el.getAttribute('data-i18n-html');
    const val = t(key);
    if (val !== key) el.innerHTML = val;
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    const val = t(key);
    if (val !== key) el.setAttribute('placeholder', val);
  });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    const val = t(key);
    if (val !== key) el.setAttribute('title', val);
  });
  root.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria-label');
    const val = t(key);
    if (val !== key) el.setAttribute('aria-label', val);
  });
}

export function messagesFor(lang) {
  return MESSAGES[isSupportedLang(lang) ? lang : DEFAULT_LANG];
}
