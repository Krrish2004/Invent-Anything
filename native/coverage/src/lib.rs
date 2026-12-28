use serde::Deserialize;

pub const LIMIT: usize = 8 * 1024 * 1024;

#[repr(u8)]
#[derive(Debug, PartialEq, Eq)]
pub enum Verdict {
    Passed = 0,
    Incomplete = 1,
    Invalid = 2,
}

impl Verdict {
    pub fn reason(&self) -> &'static str {
        match self {
            Self::Passed => "passed",
            Self::Incomplete => "incomplete",
            Self::Invalid => "invalid",
        }
    }
}

// Only these fields summarize the full matrix. The requirements array is paged.
#[derive(Deserialize)]
struct Summary<'a> {
    requirement_version: serde_json::Value,
    total: u32,
    #[serde(borrow)]
    counts: &'a serde_json::value::RawValue,
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Counts {
    real_pass_recorded: u16,
    excluded: u16,
    approved_change: u16,
    missing_checkpoint: u16,
    missing_links: u16,
    open_unknowns: u16,
    stale_checkpoint: u16,
    simulated_pass_recorded: u16,
    untested_pass_recorded: u16,
    failed: u16,
    blocked: u16,
}

fn evaluate(summary: Summary) -> Verdict {
    let Summary {
        requirement_version,
        total,
        counts,
    } = summary;
    let Ok(Counts {
        real_pass_recorded,
        excluded,
        approved_change,
        missing_checkpoint,
        missing_links,
        open_unknowns,
        stale_checkpoint,
        simulated_pass_recorded,
        untested_pass_recorded,
        failed,
        blocked,
    }) = parse_object(counts.get().as_bytes())
    else {
        return Verdict::Invalid;
    };
    let unresolved: u32 = [
        missing_checkpoint,
        missing_links,
        open_unknowns,
        stale_checkpoint,
        simulated_pass_recorded,
        untested_pass_recorded,
        failed,
        blocked,
    ]
    .into_iter()
    .map(u32::from)
    .sum();
    let accepted = u32::from(real_pass_recorded) + u32::from(excluded) + u32::from(approved_change);
    if total != accepted + unresolved || total > 2048 {
        return Verdict::Invalid;
    }
    if requirement_version.is_null() && total == 0 {
        return Verdict::Incomplete;
    }
    if !matches!(
        requirement_version.as_u64(),
        Some(1..=9_007_199_254_740_991)
    ) || total == 0
    {
        return Verdict::Invalid;
    }
    if real_pass_recorded == 0 || unresolved != 0 {
        Verdict::Incomplete
    } else {
        Verdict::Passed
    }
}

// Serde also decodes structs from positional arrays. Accept JSON objects only.
fn parse_object<'a, T: Deserialize<'a>>(input: &'a [u8]) -> Result<T, ()> {
    if input.iter().find(|byte| !byte.is_ascii_whitespace()) != Some(&b'{') {
        return Err(());
    }
    serde_json::from_slice(input).map_err(|_| ())
}

pub fn check(input: &[u8]) -> Verdict {
    if input.len() > LIMIT {
        return Verdict::Invalid;
    }
    parse_object(input).map_or(Verdict::Invalid, evaluate)
}

#[cfg(target_arch = "wasm32")]
mod browser {
    use super::*;

    // The caller writes UTF-8 into this fixed allocation before calling verdict.
    thread_local! { static INPUT: Box<[u8]> = vec![0; LIMIT].into_boxed_slice(); }

    #[unsafe(no_mangle)]
    pub extern "C" fn capacity() -> usize {
        LIMIT
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn buffer() -> *const u8 {
        INPUT.with(|input| input.as_ptr())
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn verdict(length: usize) -> u8 {
        INPUT.with(|input| input.get(..length).map_or(Verdict::Invalid, check)) as u8
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reference_cases() {
        let cases: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../cases.json")).unwrap();
        for case in cases {
            assert_eq!(
                check(case["input"].to_string().as_bytes()).reason(),
                case["expected"],
                "{}",
                case["name"]
            );
        }
    }

    #[test]
    fn malformed() {
        for input in [
            "{",
            "null",
            "[]",
            r#"{"total":1,"requirement_version":1,"counts":{"real_pass_recorded":0,"real_pass_recorded":1}}"#,
        ] {
            assert_eq!(check(input.as_bytes()), Verdict::Invalid);
        }
        assert_eq!(check(&vec![b' '; LIMIT + 1]), Verdict::Invalid);
    }
}
