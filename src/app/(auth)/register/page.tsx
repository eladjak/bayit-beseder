import type { Metadata } from "next";
import { RegisterForm } from "./register-form";

export const metadata: Metadata = {
  title: "הרשמה",
  description: "צרו חשבון חינמי ב-בית בסדר — אפליקציה לניהול הבית לזוגות, משפחות ושותפים",
  robots: { index: false, follow: false },
};

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const firstWeek = (await searchParams).next === "/first-week";
  return <RegisterForm firstWeek={firstWeek} />;
}
