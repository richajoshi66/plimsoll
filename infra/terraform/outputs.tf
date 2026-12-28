output "vercel_projects" {
  description = "For the repository variables VERCEL_API_PROJECT_ID and VERCEL_WEB_PROJECT_ID."
  value = {
    api = vercel_project.api.id
    web = vercel_project.web.id
  }
}

output "neon_projects" {
  description = "Project ids, and the hosts to use in the addresses for database.ts."
  value = {
    for key, project in neon_project.this : key => {
      id     = project.id
      host   = project.primary_compute.host
      pooler = project.primary_compute.host_pooler
    }
  }
}
