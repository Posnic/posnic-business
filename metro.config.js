const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
// Metro inlines public flags. Switching builds must not reuse pilot transforms.
const pilot = process.env.EXPO_PUBLIC_OWNER_PILOT === "1";
config.cacheVersion += pilot ? "-owner-pilot" : "-standard";

module.exports = config;
