const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
const stub = path.resolve(__dirname, "react-dom-native-stub.js");

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (
    (platform === "android" || platform === "ios") &&
    (moduleName === "react-dom" || moduleName.startsWith("react-dom/"))
  ) {
    return { type: "sourceFile", filePath: stub };
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
