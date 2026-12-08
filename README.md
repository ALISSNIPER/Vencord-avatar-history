# avatar-history
بس حجم الصورة البلوكن عبارة عن اذا شخص غير صورتة تكدر في هذة البلوكن تشوف شوكت غير الصورة و شنو الصورة الي كانت و تقدر تحفض الصورة بس حجم الصورة 128x128p
# AvatarHistory (Vencord user plugin)

Records profile picture (avatar) changes. Shows per-user history of **old picture → new picture** with date and time. Includes a history icon next to a user's name, an organized table, full-size viewing, saving at original quality, a per-user limit of 100 changes, clearing history, and a profile context-menu entry.

**This is a userplugin, not a published Vencord plugin.** It is intended for local installs in a Vencord source checkout under `src/userplugins`, not for the regular/installed Vencord version.

## Install

1. Build Vencord **from source** (not regular Vencord releases). Need **Git**, **Node.js**, **pnpm**.
```sh
git clone https://github.com/Vendicated/Vencord vencord
cd vencord
pnpm install
```
2. Copy this folder into Vencord:
```
vencord/src/userplugins/avatarHistory/
```
Result:
```
vencord/src/userplugins/avatarHistory/index.tsx
```
- Do **not** nest it deeper. 
- Do **not** leave empty files. 
- Folder name `avatarHistory`. 
- File `index.tsx`. 

```sh
# inside vencord
pnpm build
```
3. Copy contents of `vencord/dist` into `%APPDATA%/Vencord/dist`. 
4. Restart Discord. 
5. `Ctrl + ,` → **Vencord** → **Plugins** → enable **AvatarHistory**. `includeSelf` optional. 

## Download

Download this folder (`avatarHistory`) from `ALISSNIPER/avatar-history`, or download `index.tsx`, rename it `index.tsx`, and place it at `src/userplugins/avatarHistory/index.tsx`. 

## Notes

- Only events your Discord client receives are recorded. 
- An old picture can be shown if it is still served or was cached before replacement. 
- No higher resolution than the original Discord image. 
- Source repo `ALISSNIPER/avatar-history`. 
