<script lang="ts">
  // What the Oddboro app sends off the owner's computer, graded, with what is
  // still open. Its words follow docs/privacy-audit.md, and both change when a
  // change adds or removes an outbound call, an ID or a report field.
  import LegalDoc from '#lib/components/LegalDoc.svelte';
  import Meta from '#lib/components/Meta.svelte';
  import { SITE } from '#lib/site.ts';

  let { data } = $props();
</script>

<Meta
  title="{data.doc.title} · {SITE.name}"
  description="What the {SITE.name} app sends off your computer, how we grade it, and what is still open."
  path="/privacy/audit/"
/>

<LegalDoc doc={data.doc} eyebrow="Privacy" />
