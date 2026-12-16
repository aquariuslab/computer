# httpc

**HyperText Transfer Protocol Conjugate**

Authority, operation and observation, bound across the network.

httpc preserves the observable effect of an authorized operation across different representations and execution environments. Its conjugate primitive connects exact state contraction, private credential issuance, independently decoded intent and verifiable results.

The first custody client retrieves committed web content through blind, one-use credentials and an encrypted ingress. The computation client verifies reversible programs independently of the machine executing them.

## Install

Requires Node.js 22 or later and OpenSSL. Lean 4.33.1 checks the mathematical proofs.

    git clone https://github.com/colonytech/httpc.git
    cd httpc
    npm ci
    npm run demo:custody
    npm run demo

## The primitive

For a state transition F(s,a) = (o,t), the retained transition G satisfies G(π(s),a) = (o,π(t)). All finite observable traces are preserved under this projection.

The authority engine compiles the minimal observable quotient. The issuer commits its transition table; the client verifies each issuance against that commitment. A blind credential binds the authorized read to its exact operation. The gateway independently decodes the operation, checks its mirror commitment and returns a content proof.

## Results

| Measurement | Result |
|---|---:|
| Authorization states | 4,160 → 2,884 |
| Source transitions independently checked | 33,280 |
| Repeated logical transitions summarized | 10¹² in 13 table lookups, after precomputation |
| Finite reversible gate cases | 20,736 |
| Custody acceptance | 22/22 |
| Computation acceptance | 24/24 |
| Original regression tests | 14/14 |
| Lean declarations | 9 |

The repeated-transition measurement describes exact logical composition, not network requests. The custody and computation journeys run through local sockets; the custody client retrieves committed HTML.

## Verify

    npm test
    npm run accept
    npm run accept:custody
    npm run prove

## Specification

- [Conjugate primitive](docs/CONJUGATE.md)
- [First custody client](deploy/CUSTODY.md)
- [Computation protocol](docs/PRODUCT.md)
- [aquarius mathematical transfer](docs/AQUARIUS.md)
- [Attested provider profile](docs/ATTESTED-PROVIDER.md)
- [Acceptance evidence](evidence/)
- [Original design](httpc.md)

The next network implementation connects independently operated relays, attested providers, dynamic web operations and browser clients. The objective is a native web protocol for verifiable operations and private communication.

## Connected Stack

- **minefield** (shared-state Bitcoin soft-fork BIP v0.4.1, co-rotating `184`-byte binary `HTTPC02` `0x80020000` air-gap with `O(log2 delta_k)` binary lifting, and Zenodo DOI `10.5281/zenodo.24793002`): `https://github.com/colonytech/minefield`
- **denserender** (native softspace 4K GPU render engine on Apple Metal and Rust `wgpu`, `859x` 4K speedup): `https://github.com/colonytech/denserender`
- **particleaccelerator** (unified Pass H Metal/CUDA cavity engine, co-rotating `HTTPC02`, `532.31 PH/s` M1 `SSTen-MCT21` 21-cycle resonance, and `34.13 TH/s @ 1.71 J/TH` Tesla T4 `SSTen-B1-4B`): `https://github.com/colonytech/particleaccelerator`
- **frac** (bare-metal native Linux on softspace built on Omarchy with zero gate simulation, BIOS 3-stage saturation, and elastic `10^15` B cavity paging): `https://github.com/colonytech/frac`
- **pricklypair** (keyless boundary authority and mirror policy algebra): `https://github.com/colonytech/pricklypair`
- **softspace** (softspace & softerspace, IETF `draft-lmtlssss-softspace-02` Submission `173840`, archival `-00` Zenodo DOI `10.5281/zenodo.24782017`): `https://github.com/colonytech/softspace`
- **speedrunpapi** (local universal engine for building and verifying exact native programs in softspace): `https://github.com/colonytech/speedrunpapi`
- **aquarius** (Paper 2.2.0, `290` Lean 4.35.0 declarations across `22` modules, Theorems `A0–A26`, Concept DOI `10.5281/zenodo.24620018`): `https://github.com/aquariuslab/aquarius`

[License](LICENSE) · [Citation](CITATION.cff) · [Security](SECURITY.md)
