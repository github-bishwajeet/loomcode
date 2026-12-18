import { describe, expect, it } from "vitest";
import { previewsOf } from "../src/github.js";
import { linkedPrs, previewLinks } from "../src/pr-previews.js";

const CLOUDFLARE = `## Deploying web-staging with &nbsp;<a href="https://pages.dev"><img alt="Cloudflare Pages" src="https://user-images.githubusercontent.com/23264/1.png" width="16"></a> &nbsp;Cloudflare Pages

<table><tr><td><strong>Latest commit:</strong> </td><td>
<code>7e9ed2d</code>
</td></tr>
<tr><td><strong>Status:</strong></td><td>&nbsp;✅&nbsp; Deploy successful!</td></tr>
<tr><td><strong>Preview URL:</strong></td><td>
<a href='https://4b2f9f33.web-staging.pages.dev'>https://4b2f9f33.web-staging.pages.dev</a>
</td></tr>
<tr><td><strong>Branch Preview URL:</strong></td><td>
<a href='https://fix-errors.web-staging.pages.dev'>https://fix-errors.web-staging.pages.dev</a>
</td></tr>
</table>

[View logs](https://dash.cloudflare.com/?to=/abc/pages/view/web-staging/4b2f9f33)
`;

const COOLIFY = `The preview deployment for **api:main-xyz** is ready. 🟢

[Open Preview](https://1223.xyz.preview-dev.example.com) | [Open Build Logs](https://coolify-preview.example.com/project/a/deployment/b) | [Open Application Logs](https://coolify-preview.example.com/project/a/logs)`;

const QUEUED =
  "🚀 Preview build queued in Coolify. It will be served at https://1223.xyz.preview-dev.example.com once ready.";

const VERCEL = `| Name | Status | Preview | Updated |
| :--- | :----- | :------ | :------ |
| **web** | ✅ Ready ([Inspect](https://vercel.com/acme/web/abc)) | [Visit Preview](https://web-git-feat-acme.vercel.app) | Dec 17, 2026 |`;

describe("previewLinks", () => {
  it("reads Cloudflare's preview and branch preview, not its logs or logo", () => {
    expect(previewLinks(CLOUDFLARE)).toEqual([
      { url: "https://4b2f9f33.web-staging.pages.dev", label: "Preview" },
      { url: "https://fix-errors.web-staging.pages.dev", label: "Branch preview" },
    ]);
  });

  it("reads Coolify's Open Preview but not its log links", () => {
    expect(previewLinks(COOLIFY)).toEqual([
      { url: "https://1223.xyz.preview-dev.example.com", label: "Preview" },
    ]);
    expect(previewLinks(QUEUED)).toEqual([
      { url: "https://1223.xyz.preview-dev.example.com", label: "Preview" },
    ]);
  });

  it("reads Vercel's Visit Preview and skips Inspect", () => {
    expect(previewLinks(VERCEL)).toEqual([
      { url: "https://web-git-feat-acme.vercel.app", label: "Preview" },
    ]);
  });

  it("ignores ordinary links", () => {
    expect(
      previewLinks("See https://linear.app/acme/issue/X-1 and https://docs.example.com/guide."),
    ).toEqual([]);
  });
});

describe("linkedPrs", () => {
  const self = { owner: "acme", repo: "web" };
  it("finds the backend PR a frontend PR names", () => {
    expect(
      linkedPrs(
        "Goes with backend PR https://github.com/acme/studio-backend/pull/1223. Also acme/web#5 and https://github.com/acme/web/pull/9.",
        self,
      ),
    ).toEqual([{ owner: "acme", repo: "studio-backend", number: 1223, backend: true }]);
  });
  it("tells a backend from any other linked repo", () => {
    expect(linkedPrs("Needs acme/docs#4 first", self)).toEqual([
      { owner: "acme", repo: "docs", number: 4, backend: false },
    ]);
  });
});

describe("previewsOf", () => {
  it("puts the branch preview first and reads only bot comments and deployments", () => {
    const links = previewsOf({
      url: "https://github.com/acme/web/pull/1",
      title: "x",
      body: "",
      comments: {
        nodes: [
          { author: { __typename: "User" }, body: "try https://mine.pages.dev" },
          { author: { __typename: "Bot" }, body: CLOUDFLARE },
        ],
      },
      commits: {
        nodes: [
          {
            commit: {
              deployments: {
                nodes: [
                  {
                    environment: "Preview",
                    latestStatus: {
                      environmentUrl: "https://web-abc.vercel.app",
                      state: "SUCCESS",
                    },
                  },
                  {
                    environment: "Production",
                    latestStatus: { environmentUrl: "https://old.example.com", state: "INACTIVE" },
                  },
                ],
              },
            },
          },
        ],
      },
    });
    expect(links.map((l) => [l.label, l.url])).toEqual([
      ["Branch preview", "https://fix-errors.web-staging.pages.dev"],
      ["Preview", "https://web-abc.vercel.app"],
      ["Preview", "https://4b2f9f33.web-staging.pages.dev"],
    ]);
  });
});
