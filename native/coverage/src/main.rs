use ia_coverage::{LIMIT, Verdict, check};
use std::{
    io::{self, Read},
    process::ExitCode,
};

fn main() -> ExitCode {
    let mut input = Vec::new();
    let verdict = match io::stdin().take(LIMIT as u64 + 1).read_to_end(&mut input) {
        Ok(_) => check(&input),
        Err(error) => {
            eprintln!("Could not read coverage report: {error}");
            Verdict::Invalid
        }
    };
    println!(
        "{}",
        serde_json::json!({"passed": verdict == Verdict::Passed, "reason": verdict.reason()})
    );
    ExitCode::from(verdict as u8)
}
