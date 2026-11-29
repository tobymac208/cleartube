import { Navigate, Route, Routes } from "react-router";
import {
  PublicOnly,
  RequireAdmin,
  RequireAuth,
  RequireTerms,
  RequireTopics,
} from "./components/guards";
import { AgreePage } from "./pages/AgreePage";
import { PrivacyPage, TermsPage } from "./pages/LegalPages";
import { AdminPage } from "./pages/AdminPage";
import { Layout } from "./components/Layout";
import { RouteAnnouncer } from "./components/RouteAnnouncer";
import { FeedPage } from "./pages/FeedPage";
import { FilterPage } from "./pages/FilterPage";
import { ForgotPasswordPage } from "./pages/ForgotPasswordPage";
import { LoginPage } from "./pages/LoginPage";
import { OnboardingPage } from "./pages/OnboardingPage";
import { RegisterPage } from "./pages/RegisterPage";
import { ResetPasswordPage } from "./pages/ResetPasswordPage";
import { SettingsPage } from "./pages/SettingsPage";
import { VerifyEmailPage } from "./pages/VerifyEmailPage";
import { WeekPage } from "./pages/WeekPage";

export function App() {
  return (
    <>
      <RouteAnnouncer />
      <Routes>
        <Route element={<PublicOnly />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
        </Route>
        {/* Recovery pages and emailed links work whether or not this browser is signed in. */}
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route element={<RequireAuth />}>
          <Route path="/agree" element={<AgreePage />} />
          <Route element={<Layout />}>
            {/* Account settings, including deletion, stay reachable before agreeing. */}
            <Route path="/settings" element={<SettingsPage />} />
            <Route element={<RequireTerms />}>
              <Route path="/onboarding" element={<OnboardingPage />} />
              <Route path="/filter" element={<FilterPage />} />
              <Route path="/week" element={<WeekPage />} />
              <Route element={<RequireAdmin />}>
                <Route path="/admin" element={<AdminPage />} />
              </Route>
              <Route element={<RequireTopics />}>
                <Route path="/feed" element={<FeedPage />} />
              </Route>
            </Route>
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/feed" replace />} />
      </Routes>
    </>
  );
}
