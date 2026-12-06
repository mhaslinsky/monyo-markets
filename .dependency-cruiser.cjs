const testPaths = "^(test|apps/bot/test)/";
const botPath = "^apps/bot/";
const nextSitePath = "^apps/site/";
const botSource = botPath + "src/";
const botFeatureSource = botSource + "[^/]+/(?!index\\.ts$)";

module.exports = {
  forbidden: [
    {
      name: "no-cross-feature-source-imports",
      severity: "error",
      from: {
        path: botSource + "([^/]+)/",
        pathNot: testPaths,
      },
      to: {
        path: botFeatureSource,
        pathNot: botSource + "$1/",
      },
    },
    {
      name: "no-bot-root-imports-from-feature-source",
      severity: "error",
      from: {
        path: botSource + "[^/]+$",
        pathNot: testPaths,
      },
      to: {
        path: botFeatureSource,
      },
    },
    {
      name: "no-bot-imports-from-next-site",
      severity: "error",
      from: { path: botPath },
      to: { path: nextSitePath },
    },
    {
      name: "no-next-site-imports-from-other-apps",
      severity: "error",
      from: { path: nextSitePath },
      to: { path: "^apps/(?!site/)" },
    },
    {
      name: "no-package-imports-from-apps",
      severity: "error",
      from: {
        path: "^packages/",
        pathNot: testPaths,
      },
      to: {
        path: "^apps/",
      },
    },
    {
      name: "no-source-imports-from-tests",
      severity: "error",
      from: {
        path: "^(apps|packages)/",
        pathNot: testPaths,
      },
      to: {
        path: testPaths,
      },
    },
  ],
  options: {
    exclude: "^apps/site/(\\.next/|next-env\\.d\\.ts$)",
    doNotFollow: {
      path: "(^|/)node_modules/",
    },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
    },
    tsConfig: {
      fileName: "tsconfig.json",
    },
    tsPreCompilationDeps: true,
  },
};
