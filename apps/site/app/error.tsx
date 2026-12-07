"use client";

export default function PageError() {
  return (
    <main>
      <h1>Something went wrong</h1>
      <a href="/">Home</a>
      <form className="sign-out" method="post" action="/auth/logout"><button>Sign out</button></form>
    </main>
  );
}
