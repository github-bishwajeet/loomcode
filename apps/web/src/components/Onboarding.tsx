import { AddProject } from "./AddProject";

export function Onboarding() {
  return (
    <div className="flex flex-1 items-center justify-center p-8">
      <div className="w-full max-w-lg">
        <img src="/icon.svg" alt="" className="mb-4 size-10" />
        <h1 className="mb-1 text-2xl font-semibold text-neutral-100">Welcome to Loom</h1>
        <p className="mb-6 text-neutral-400">
          Point Loom at a project folder. Your coding agent works inside it, and you approve file
          edits and commands before they run.
        </p>
        <AddProject autoFocus />
      </div>
    </div>
  );
}
