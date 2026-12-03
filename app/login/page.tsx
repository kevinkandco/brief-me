import { redirect } from "next/navigation";

// No sign-in for the single-user test. Old links land on Today.
export default function Login() {
  redirect("/");
}
