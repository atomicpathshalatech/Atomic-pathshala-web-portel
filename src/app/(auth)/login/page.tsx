import type { Metadata } from "next";
import { Suspense } from "react";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { LoginForm } from "@/components/auth/LoginForm";

export const metadata: Metadata = {
  title: "Log In",
  description: "Log in to your Atomic Pathshala account.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams?: { callbackUrl?: string };
}) {
  const session = await getServerSession(authOptions);
  if (session?.user?.id) {
    const rawCb = searchParams?.callbackUrl;
    if (rawCb && rawCb.startsWith("/") && !rawCb.startsWith("//")) {
      redirect(rawCb);
    }
    const role = (session.user as { role?: string | null }).role;
    redirect(!role || role === "STUDENT" || role === "PARENT" ? "/dashboard" : "/team");
  }
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
