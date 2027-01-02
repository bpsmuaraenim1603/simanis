import { jobs, picture, settle, Job, Vault } from "./fieldVault";

export const tagPrefix = "simanis-field-v1:";
export const identityQuery =
  "query FieldIdentity { getLoggedInUser { user { id } } }";
export const syncMutation = `
  mutation SyncSurveySample(
    $input: PatchUserSamplesDTO!
    $owner: String!
    $activityId: String!
    $review: Boolean!
    $expected: String!
    $photo: Upload
  ) {
    syncSurveySample(
      input: $input
      owner: $owner
      activityId: $activityId
      review: $review
      expected: $expected
      photo: $photo
    ) {
      id
      totalAssigned
      submitCount
      approvedCount
      rejectedCount
      lastUpdated
      samples {
        id
        nus
        identity
        cacahStatus
        approvalStatus
        geoLat
        geoLng
        geoCapturedAt
        photoPath
        photoCapturedAt
        updatedAt
      }
    }
  }
`;

export async function drain(
  v: Vault,
  identify: () => Promise<string | undefined>,
  send: (job: Job, photo?: File) => Promise<any>,
  active: () => boolean,
  notify: (job: Job, ok: boolean) => void,
) {
  const work = async () => {
    const pending = (await jobs(v)).filter((j) => !j.error);
    if (!pending.length || !active()) return;
    if ((await identify()) !== v.owner) throw Error("session");
    for (const job of pending) {
      if (!active()) return;
      const photo = await picture(v, job);
      let sample;
      try {
        sample = await send(job, photo);
        const expected = job.input.updateSamples?.[0]?.id;
        if (
          !sample?.id ||
          (expected && expected !== sample.id) ||
          (!expected && sample.nus !== job.nus) ||
          (photo && !sample.photoPath)
        )
          throw Error("Konfirmasi belum lengkap");
      } catch (e: any) {
        const reason = e?.graphQLErrors?.[0]?.message;
        if (
          !reason ||
          /unauth|token|sesi|database|emaxconn|timeout|internal server|connection|ECONN/i.test(
            reason,
          )
        )
          throw e;
        await settle(
          v,
          job,
          /prisma|invocation|Unknown argument/i.test(reason)
            ? "Data atau penugasan tidak lagi sesuai. Periksa saat online."
            : reason.slice(0, 200),
        );
        notify(job, false);
        continue;
      }
      await settle(v, job, null, { ...sample, photoPath: !!sample.photoPath });
      notify(job, true);
    }
  };
  // Always read jobs inside the lock, including after another tab/worker finishes.
  if (navigator.locks) await navigator.locks.request(tagPrefix + v.owner, work);
  else await work();
}
