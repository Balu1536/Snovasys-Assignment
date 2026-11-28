import { AuthProvider } from "@/components/AuthProvider";
import Navbar from "@/components/Navbar";
import LoginForm from "@/components/LoginForm";

export default function LoginPage() {
  return (
    <AuthProvider>
      <Navbar />
      <LoginForm />
    </AuthProvider>
  );
}
