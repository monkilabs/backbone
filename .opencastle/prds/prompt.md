"# BACKBONE
I would like the backbone repo to be an application scaffoding for different projects.
It should be easy to install via npx, similar way how opencastle is.

## It should scaffold:
- nx monorepo with:
  - @monkilabs scope (@monkilabs/backbone)
  - nextjs app
  - ionic app for mobile version
    - https://github.com/nxext/nx-extensions
    - https://github.com/mlynch/nextjs-tailwind-ionic-capacitor-starter
  - ui library for components
  - library for llm prompts and tools
  - templates folder placeholder
  - docs folder placeholder

## The tech stack should be:
- nx
- nextjs
- jest
- playwright
- ionic with capacitor
- tailwind
- convex/supabase (let user to select one)
- resend
- setup for deployments to coolify (https://coolify.io/docs/) via github actions (when merged to main, the deployment should be triggered)

The app should not be styled, the whole bootstrap should be project agnostic, but ready to go"