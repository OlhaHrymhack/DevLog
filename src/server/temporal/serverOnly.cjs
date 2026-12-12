// Worker — серверний процес поза Next.js: маркер `server-only` тут порожній.
// `--conditions=react-server` не підходить: агенти імпортують публічний index entities, де є й UI,
// а серверна збірка React не має `createContext`.
const path = require.resolve("server-only");
require.cache[path] = { id: path, filename: path, loaded: true, exports: {} };
