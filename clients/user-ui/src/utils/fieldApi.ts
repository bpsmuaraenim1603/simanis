import { gql, ApolloClient } from "@apollo/client";
import { GET_USER_PROGRESS_BY_ID } from "@/src/graphql/actions/find-userprogress-byid.action";
import { useQuery } from "@apollo/client";

export const SUPERVISOR_ACTIVITIES = gql`
  query SupervisorSurveyActivities {
    supervisorSurveyActivities {
      id
      name
      activityType
      surveyActivityId
      startDate
      endDate
      photosArchived
      archivedCount
      archiveState
      archiveQueued
      archiveFailed
    }
  }
`;
const PHOTO = gql`
  query SurveyFieldPhoto($id: String!) {
    surveyFieldPhoto(id: $id)
  }
`;
export function useFieldPhoto(sample: any, visible: boolean, online: boolean) {
  const { data, variables, loading } = useQuery(PHOTO, {
    variables: { id: sample?.id ?? "" },
    skip: !visible || !online || !sample?.photoPath,
    fetchPolicy: "network-only",
  });
  return loading || variables?.id !== sample?.id
    ? null
    : data?.surveyFieldPhoto;
}
export const SYNC = gql`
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
export async function send(
  client: ApolloClient<any>,
  owner: string,
  activityId: string,
  expected: string,
  input: any,
  photo?: File,
  review = false,
) {
  const result = await client.mutate({
    mutation: SYNC,
    variables: { owner, activityId, expected, input, photo, review },
    fetchPolicy: "no-cache",
    context: { fetchOptions: { signal: AbortSignal.timeout(60000) } },
  });
  const up = result.data?.syncSurveySample;
  const sample = up?.samples?.[0];
  if (!sample?.id || up.id !== input.userProgressId)
    throw Error("Belum ada konfirmasi server.");
  // Patch an already-open block without replacing the whole sample list with one row.
  try {
    const options = {
      query: GET_USER_PROGRESS_BY_ID,
      variables: { userProgressId: up.id },
    };
    const cached: any = client.readQuery(options);
    if (cached?.userProgressById) {
      const old = cached.userProgressById;
      const samples = old.samples
        .filter((s: any) => s.id !== sample.id)
        .concat(sample);
      client.writeQuery({
        ...options,
        data: { userProgressById: { ...old, ...up, samples } },
      });
    } else {
      const { samples, ...counts } = up;
      client.cache.writeFragment({
        id: client.cache.identify(up),
        fragment: gql`
          fragment SyncCounts on UserProgressType {
            id
            totalAssigned
            submitCount
            approvedCount
            rejectedCount
            lastUpdated
          }
        `,
        data: counts,
      });
    }
  } catch {
    client.cache.evict({ id: client.cache.identify(up), fieldName: "samples" });
  }
  return sample;
}
export async function prepare() {
  if (!window.isSecureContext || !("serviceWorker" in navigator))
    throw Error("Akses offline memerlukan HTTPS atau localhost.");
  await navigator.serviceWorker.register("/field-sw.js", { scope: "/" });
  const reg = await navigator.serviceWorker.ready;
  const res = await fetch("/lapangan", {
    cache: "reload",
    credentials: "omit",
  });
  if (!res.ok || res.redirected)
    throw Error("Halaman offline tidak dapat diunduh.");
  const html = new DOMParser().parseFromString(await res.text(), "text/html");
  const assets = Array.from(
    new Set(
      Array.from(
        html.querySelectorAll(
          'script[src],link[rel="stylesheet"],link[rel="preload"][as="font"]',
        ),
      )
        .map((el) => el.getAttribute("src") || el.getAttribute("href"))
        .filter((x) => x?.startsWith("/_next/static/")),
    ),
  );
  if (!reg.active) throw Error("Penyimpanan offline belum siap.");
  await new Promise<void>((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(
      () => reject(Error("Waktu unduh terlewat. Coba lagi.")),
      90000,
    );
    channel.port1.onmessage = (e) => {
      clearTimeout(timer);
      channel.port1.close();
      if (e.data) resolve();
      else
        reject(
          Error(
            "Gagal menyimpan aplikasi. Periksa jaringan dan ruang penyimpanan.",
          ),
        );
    };
    reg.active!.postMessage({ type: "prepare", assets }, [channel.port2]);
  });
}
