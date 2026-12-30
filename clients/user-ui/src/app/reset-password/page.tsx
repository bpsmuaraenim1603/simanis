import ResetPassword from "@/src/shared/Auth/ResetPassword";

type PageProps = {
  searchParams: Promise<{ verify?: string | string[] }>;
};

export default async function Page({ searchParams }: PageProps) {
  const { verify } = await searchParams;
  const token = typeof verify === "string" ? verify : "";
  return <ResetPassword activationToken={token} />;
}
