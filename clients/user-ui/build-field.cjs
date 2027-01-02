// Generate a classic worker without shipping Next or Apollo to the background.
const ts = require("typescript");
const fs = require("node:fs");
require("@next/env").loadEnvConfig(
  process.cwd(),
  process.argv.includes("--dev"),
);
const modules = ["fieldVault", "fieldQueue", "fieldBackground"];
const sources = modules.map((name) => {
  const code = fs.readFileSync("src/utils/" + name + ".ts", "utf8");
  const js = ts.transpileModule(code, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  return 'load("./' + name + '",function(exports,require){\n' + js + "\n});";
});
const user = process.env.NEXT_PUBLIC_USER_SERVER_URI;
const survey = process.env.NEXT_PUBLIC_SURVEYACT_SERVER_URI;
if (!user || !survey) throw Error("Missing SIMANIS API endpoints");
fs.writeFileSync(
  "public/field-queue.js",
  `(()=>{
const USER_API=${JSON.stringify(user)}, SURVEY_API=${JSON.stringify(survey)};
const modules={};
function load(id,init){init(modules[id]={},key=>modules[key])}
${sources.join("\n")}
})();\n`,
);
