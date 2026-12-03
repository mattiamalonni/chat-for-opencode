/** The project's public links, derived from package.json so they are defined in one place. */
export interface ProjectLinks {
  marketplace?: string;
  review?: string;
  repository?: string;
  issues?: string;
  sponsor?: string;
}

export interface ProjectPackage {
  name?: string;
  publisher?: string;
  repository?: { url?: string };
  bugs?: { url?: string };
  sponsor?: { url?: string };
}

export function projectLinks(pkg: ProjectPackage): ProjectLinks {
  const repo = pkg.repository?.url?.replace(/^git\+/, "").replace(/\.git$/, "");
  const repository = repo && /^https:\/\/github\.com\//.test(repo) ? repo : undefined;
  const marketplace =
    pkg.publisher && pkg.name ? `https://marketplace.visualstudio.com/items?itemName=${pkg.publisher}.${pkg.name}` : undefined;
  return {
    ...(marketplace ? { marketplace, review: `${marketplace}&ssr=false#review-details` } : {}),
    ...(repository ? { repository, issues: pkg.bugs?.url ?? `${repository}/issues` } : {}),
    ...(pkg.sponsor?.url ? { sponsor: pkg.sponsor.url } : {}),
  };
}
