//! The shell's TLS. Every request the shell makes to the internet (the update
//! check, the update's download, an error report) goes through rustls, and
//! rustls uses the crypto provider the process installs. This one is AWS-LC,
//! which offers X25519MLKEM768 first: a key exchange that stays private even
//! from a future quantum computer, with plain X25519 beside it for servers
//! that do not know it yet. ring, the other provider, has no ML-KEM.
//!
//! The updater installs ring only when no provider is installed yet, so
//! `install` runs first thing in `main`, and again before a report, which may
//! come from the panic hook.

/// Makes AWS-LC the process's crypto provider. A second call changes nothing.
pub fn install() {
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
}

#[cfg(test)]
mod tests {
    use rustls::crypto::CryptoProvider;
    use rustls::NamedGroup;

    #[test]
    fn offers_the_post_quantum_key_exchange_first() {
        super::install();
        let provider = CryptoProvider::get_default().expect("a provider is installed");
        let groups: Vec<NamedGroup> = provider.kx_groups.iter().map(|g| g.name()).collect();
        assert_eq!(groups.first(), Some(&NamedGroup::X25519MLKEM768));
        assert!(groups.contains(&NamedGroup::X25519), "{groups:?}");
    }

    /// Run by hand, since it needs the internet:
    /// `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml -- --ignored post_quantum`.
    /// Cloudflare's trace page names the key exchange the connection used, so
    /// this checks the same reqwest and rustls the updater and reports use.
    #[test]
    #[ignore = "needs the internet"]
    fn a_real_connection_uses_post_quantum() {
        super::install();
        let trace = reqwest::blocking::get("https://pq.cloudflareresearch.com/cdn-cgi/trace")
            .and_then(|r| r.text())
            .expect("Cloudflare answered");
        assert!(trace.lines().any(|l| l == "kex=X25519MLKEM768"), "{trace}");
    }
}
