// Inline validation with the shared schemas, and the protected-route redirect back to the original page.
import { describe, expect, test } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AuthProvider, Protected } from "../auth/AuthContext.js";
import { LoginPage, SignupPage } from "./AuthPages.js";
import { fail, mockFetch, ok } from "../test/http.js";

describe("account pages", () => {
  test("signup validates inline and never calls the server with a weak password", async () => {
    const { calls } = mockFetch({ "POST /api/v1/auth/refresh": () => fail(401, "REFRESH_REQUIRED", "Sign in.") });
    render(<AuthProvider><SignupPage /></AuthProvider>);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password123" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("This password is too common. Choose another.")).toBeTruthy();
    expect(calls.some((c) => c.key === "POST /api/v1/auth/signup")).toBe(false);
  });

  test("signup ends on a check-your-inbox step that continues to sign in with the email filled in", async () => {
    history.replaceState(null, "", "/signup");
    mockFetch({
      "POST /api/v1/auth/refresh": () => fail(401, "REFRESH_REQUIRED", "Sign in."),
      "GET /api/v1/client-config": () => ok({ googleLogin: false }),
      "POST /api/v1/auth/signup": () => ok({}, 202),
    });
    render(<AuthProvider><SignupPage /></AuthProvider>);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect((await screen.findByRole("status")).textContent).toContain("ada@example.test");
    fireEvent.click(screen.getByRole("button", { name: "Continue to sign in" }));
    expect(location.pathname + location.search).toBe("/login?email=ada%40example.test");
  });

  test("a signed-out visitor to a protected page goes to login with the page as next, then returns", async () => {
    history.replaceState(null, "", "/check?x=1");
    mockFetch({
      "POST /api/v1/auth/refresh": () => fail(401, "REFRESH_REQUIRED", "Sign in."),
      "GET /api/v1/client-config": () => ok({ googleLogin: false }),
      "POST /api/v1/auth/login": () => ok({ accessToken: "t", user: { id: "u", email: "ada@example.test", emailVerified: true, hasPassword: true, googleLinked: false } }),
    });
    const { rerender } = render(<AuthProvider><Protected><p>secret page</p></Protected></AuthProvider>);
    expect(screen.getByRole("status").textContent).toMatch(/Loading your session/);
    await waitFor(() => expect(location.pathname).toBe("/login"));
    expect(new URLSearchParams(location.search).get("next")).toBe("/check?x=1");
    rerender(<AuthProvider><LoginPage /></AuthProvider>);
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "ada@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(location.pathname + location.search).toBe("/check?x=1"));
    expect(screen.queryByText("secret page")).toBeNull();
  });

  test("login shows the server's generic error", async () => {
    history.replaceState(null, "", "/login");
    mockFetch({
      "POST /api/v1/auth/refresh": () => fail(401, "REFRESH_REQUIRED", "Sign in."),
      "GET /api/v1/client-config": () => ok({ googleLogin: false }),
      "POST /api/v1/auth/login": () => fail(401, "INVALID_CREDENTIALS", "Invalid email or password."),
    });
    render(<AuthProvider><LoginPage /></AuthProvider>);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Invalid email or password.");
  });
});
