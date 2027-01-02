// Built together with the same vault and queue code used by the pages.
import { drain, identityQuery, syncMutation, tagPrefix } from "./fieldQueue";
import { deviceVault, pendingCount } from "./fieldVault";

declare const USER_API: string, SURVEY_API: string;
const scope = self as any;
async function sync(owner: string) {
  if (!owner || !scope.cookieStore || !(await pendingCount(owner))) return;
  const credentials = async () =>
    Promise.all(
      ["access_token", "refresh_token"].map(
        async (name) => (await scope.cookieStore.get(name))?.value || "",
      ),
    );
  const [access, refresh] = await credentials();
  if (!access && !refresh) return;
  async function execute(
    endpoint: string,
    operationName: string,
    query: string,
    variables: any = {},
    photo?: File,
  ) {
    const [a, r] = await credentials();
    if (a !== access || r !== refresh) throw Error("session changed");
    const url = new URL(endpoint, location.origin);
    if (
      !/^https?:$/.test(url.protocol) ||
      (location.protocol === "https:" && url.protocol !== "https:")
    )
      throw Error("invalid API");
    const headers = new Headers({
      accesstoken: access,
      refreshtoken: refresh,
      "apollo-require-preflight": "true",
    });
    const payload = JSON.stringify({ operationName, query, variables });
    let body: FormData | string = payload;
    if (photo) {
      body = new FormData();
      body.append("operations", payload);
      body.append("map", JSON.stringify({ "0": ["variables.photo"] }));
      body.append("0", photo, "foto.jpg");
    } else headers.set("Content-Type", "application/json");
    const response = await fetch(url, {
      method: "POST",
      headers,
      body,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(45000),
    });
    if (!response.ok) throw Error("API unavailable");
    const result = await response.json();
    if (result.errors?.length) throw { graphQLErrors: result.errors };
    return result.data;
  }
  const vault = await deviceVault(owner);
  const channel = new BroadcastChannel(tagPrefix + owner);
  try {
    await drain(
      vault,
      async () =>
        (await execute(USER_API, "FieldIdentity", identityQuery))
          ?.getLoggedInUser?.user?.id,
      async (job, photo) => {
        const data = await execute(
          SURVEY_API,
          "SyncSurveySample",
          syncMutation,
          {
            input: job.input,
            owner,
            activityId: job.activityId,
            expected: job.expected,
            review: false,
            photo: null,
          },
          photo,
        );
        const up = data?.syncSurveySample;
        if (up?.id !== job.up) throw Error("missing confirmation");
        return up.samples?.[0];
      },
      () => true,
      (_, ok) => channel.postMessage({ ok }),
    );
  } finally {
    channel.close();
  }
}
scope.addEventListener("sync", (event: any) => {
  if (event.tag.startsWith(tagPrefix))
    event.waitUntil(sync(event.tag.slice(tagPrefix.length)));
});
