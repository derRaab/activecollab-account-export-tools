import { Link, Outlet, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ApiError } from "../api";

export function RootLayout() {
  return <Outlet />;
}

export function NotFoundPage() {
  return (
    <Centered>
      <h1 className="text-xl font-semibold">Not found</h1>
      <p className="mt-2 text-slate-600">This record doesn't exist in this export.</p>
      <p className="mt-4">
        <Link to="/exports">Choose an export</Link>
      </p>
    </Centered>
  );
}

export function ErrorPage({ error }: ErrorComponentProps) {
  const router = useRouter();
  const notReady = error instanceof ApiError && error.status === 409;
  return (
    <Centered>
      <h1 className="text-xl font-semibold">{notReady ? "This export isn't ready" : "Something went wrong"}</h1>
      <p className="mt-2 text-slate-600">
        {notReady ? "It is being imported, or it needs to be imported again." : error instanceof ApiError ? `The server answered ${error.status} (${error.code}).` : "The page could not be loaded."}
      </p>
      <div className="mt-4 flex justify-center gap-4">
        <button className="text-indigo-700 hover:underline" onClick={() => router.invalidate()}>
          Try again
        </button>
        <Link to="/exports">Choose an export</Link>
      </div>
    </Centered>
  );
}

export function Centered({ children }: { children: ReactNode }) {
  return <div className="mx-auto mt-24 max-w-md rounded-lg border border-slate-200 bg-white p-8 text-center shadow-sm">{children}</div>;
}
