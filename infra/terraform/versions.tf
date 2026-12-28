terraform {
  # Write-only arguments, which keep our secrets out of the state, came with 1.11.
  required_version = ">= 1.11"

  required_providers {
    neon = {
      source = "neondatabase/neon"
      # Neon's own provider is a beta. Terraform installs one only when it is named exactly.
      version = "0.19.0-beta.5"
    }
    vercel = {
      source  = "vercel/vercel"
      version = "~> 5.34"
    }
  }
}

# Both read their tokens from the environment: NEON_API_KEY and VERCEL_API_TOKEN.
provider "neon" {}
provider "vercel" {
  team = var.vercel_team
}
