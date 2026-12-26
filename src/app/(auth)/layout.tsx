import { Navbar } from "@/components/landing/Navbar";
import { Footer } from "@/components/landing/Footer";
import { AuthShell } from "@/components/auth/AuthShell";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    // Website: header + footer around the form. Android app: the form alone (AuthShell).
    // (No external OTP-widget script — the OTP flow is fully server-side.)
    <AuthShell header={<Navbar />} footer={<Footer />}>
      {children}
    </AuthShell>
  );
}
