import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig } from "./auth.config";

// Uses the edge-safe config only (no Credentials provider / bcrypt / Prisma)
// so this middleware can run without pulling Node-only APIs into the Edge
// bundle. Route handlers and server actions use the full config in auth.ts.
const { auth } = NextAuth(authConfig);

const PUBLIC_PATHS = ["/login"];

export default auth((req) => {
  const { pathname } = req.nextUrl;
  const isPublic = PUBLIC_PATHS.some((p) => pathname.startsWith(p));
  // The registered office kiosk opens PulseClock check-in without an app
  // login. Here we only see that the cookie exists; the page and the
  // check-in action verify it against the database. /human/ holds the
  // face-recognition model files that page loads.
  const kioskPage = pathname === "/pulseclock" && req.cookies.has("pulse_kiosk");
  const faceModels = pathname.startsWith("/human/");

  if (!req.auth && !isPublic && !kioskPage && !faceModels) {
    const loginUrl = new URL("/login", req.nextUrl.origin);
    loginUrl.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (req.auth && pathname === "/login") {
    return NextResponse.redirect(new URL("/", req.nextUrl.origin));
  }
});

export const config = {
  // Run on pages only, not API routes — this redirect-to-/login behavior
  // is a page-navigation UX, not an API auth mechanism. Route Handlers
  // under /api/ (auth's own callback routes, and the one-time admin seed
  // trigger that must be reachable before any user exists) do their own
  // auth checks instead. Also excludes static brand assets and the
  // metadata icon routes Next generates from app/icon.png and
  // app/apple-icon.png — without this, an unauthenticated request for any
  // of them (e.g. the logo on the login page itself, or a browser
  // fetching the favicon before sign-in) got redirected to /login and
  // rendered as a broken image.
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|brand/).*)"],
};
