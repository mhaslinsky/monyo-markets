module.exports = {
  forbidden: [
    {
      name: "no-cross-feature-source-imports",
      severity: "error",
      from: {
        path: "^apps/bot/src/([^/]+)/",
      },
      to: {
        path: "^apps/bot/src/[^/]+/(?!index\\.ts$)",
        pathNot: "^apps/bot/src/$1/",
      },
    },
    {
      name: "no-bot-imports-from-site",
      severity: "error",
      from: {
        path: "^apps/bot/",
      },
      to: {
        path: "^src/",
      },
    },
    {
      name: "no-site-imports-from-apps",
      severity: "error",
      from: {
        path: "^src/",
      },
      to: {
        path: "^apps/",
      },
    },
    {
      name: "no-package-imports-from-apps-or-site",
      severity: "error",
      from: {
        path: "^packages/",
      },
      to: {
        path: "^(apps|src)/",
      },
    },
  ],
  options: {
    doNotFollow: {
      path: "(^|/)node_modules/",
    },
    exclude: {
      path: "^(test|apps/bot/test)/",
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
