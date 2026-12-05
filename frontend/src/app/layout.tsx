import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";
import Footer from "@/components/Footer";
import RefreshButton from "@/components/RefreshButton";
import VisitTracker from "@/components/VisitTracker";
import PwaSupport from "@/components/PwaSupport";
import PendingCheckIns from "@/components/PendingCheckIns";

export const viewport: Viewport = {
  themeColor: "#9b6308",
};

export const metadata: Metadata = {
  title: "Linkpii Church Management",
  appleWebApp: { capable: true, title: "Linkpii", statusBarStyle: "default" },
  description: "Attendance, tithes, visitors, and membership management for your congregation.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <body className="min-h-full flex flex-col" suppressHydrationWarning>
        <AuthProvider>
          <div className="flex-1 flex flex-col">{children}</div>
          <PendingCheckIns />
        </AuthProvider>
        <Footer />
        <RefreshButton />
        <VisitTracker />
        <PwaSupport />
      </body>
    </html>
  );
}
