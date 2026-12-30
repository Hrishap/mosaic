use mosaic_planner::explain::{known, plain, Cause};

const DISK: &str = "The disk is full.";
const BUILD: Option<[&str; 3]> = Some(["build-essential", "gcc gcc-c++ make", "base-devel"]);

fn cause(line: &str) -> Cause {
    known(line, true, "exit 1").unwrap_or_else(|| panic!("no cause for {line}"))
}

fn check(text: &str, lines: &[&str]) {
    for line in lines {
        let found = cause(&format!("before\n  {line}  \nafter\n"));
        assert_eq!((found.text.as_str(), found.line.as_str()), (text, *line));
        assert_eq!(found.packages, None, "{line}");
    }
}

#[test]
fn each_row_matches_the_real_text() {
    check(
        "The network or the server's name could not be reached.",
        &[
            "curl: (6) Temporary failure in name resolution",
            "fatal: unable to access 'https://x/': Could not resolve host: x",
            "ssh: connect: Name or service not known",
            "npm error code EAI_AGAIN",
            "npm error code ENOTFOUND",
            "error: dns error: failed to lookup address information",
            "dial tcp: lookup proxy.golang.org: no such host",
            "java.net.UnknownHostException: repo.maven.apache.org",
            "connect: Network is unreachable",
            "npm error code ENETUNREACH",
        ],
    );
    check(
        DISK,
        &[
            "tar: x: Cannot write: No space left on device",
            "npm error code ENOSPC",
        ],
    );
    check(
        "The step tried to write outside the project folder, or in .git. The sandbox stops that.",
        &[
            "mkdir: cannot create directory '/x': Read-only file system",
            "npm error code EROFS",
        ],
    );
    check(
        "The header openssl/ssl.h is missing. It comes with a library's development package.",
        &[
            "src/a.c:1:10: fatal error: openssl/ssl.h: No such file or directory",
            "src/a.c:1:10: fatal error: 'openssl/ssl.h' file not found",
        ],
    );
    check(
        "The library pq is missing. It needs its development package.",
        &[
            "/usr/bin/ld: cannot find -lpq: No such file or directory",
            "ld.lld: error: unable to find library -lpq",
            "Package pq was not found in the pkg-config search path.",
            "No package 'pq' found",
            "Package 'pq' not found",
        ],
    );
    check(
        "A service the step needs did not answer. It may not be running.",
        &[
            "psql: error: Connection refused",
            "dial tcp 127.0.0.1:5432: connect: connection refused",
            "Error: connect ECONNREFUSED 127.0.0.1:5432",
            "ConnectionRefusedError: [Errno 111]",
        ],
    );
    check(
        "The step ran out of memory.",
        &[
            "FATAL ERROR: Reached heap limit - JavaScript heap out of memory",
            "Exception in thread \"main\" java.lang.OutOfMemoryError: Java heap space",
            "g++: fatal error: Killed signal terminated program cc1plus",
            "process didn't exit successfully: `rustc` (signal: 9, SIGKILL: kill)",
        ],
    );
}

#[test]
fn a_missing_program_names_its_packages() {
    let pkg = Some(["pkg-config", "pkgconf-pkg-config", "pkgconf"]);
    for (line, name, packages) in [
        ("/bin/sh: 1: g++: not found", "g++", BUILD),
        ("sh: 1: cc: not found", "cc", BUILD),
        ("sh: c++: not found", "c++", BUILD),
        ("/bin/sh: line 1: make: not found", "make", BUILD),
        ("bash: line 3: gcc: command not found", "gcc", BUILD),
        (
            "/bin/bash: pkg-config: command not found",
            "pkg-config",
            pkg,
        ),
        (
            "make: cmake: No such file or directory",
            "cmake",
            Some(["cmake"; 3]),
        ),
        ("npm error Error: spawn python2 ENOENT", "python2", None),
        ("error: linker `cc` not found", "cc", BUILD),
        (
            "exec: \"git\": executable file not found in $PATH",
            "git",
            Some(["git"; 3]),
        ),
        ("env: 'node': No such file or directory", "node", None),
        (
            "/usr/bin/env: ‘python’: No such file or directory",
            "python",
            None,
        ),
        (
            "error: command 'gcc' failed: No such file or directory",
            "gcc",
            BUILD,
        ),
        ("is `cmake` not installed?", "cmake", Some(["cmake"; 3])),
    ] {
        let found = cause(line);
        let text = format!("The program {name} is needed and was not found.");
        assert_eq!((found.text, found.line.as_str()), (text, line));
        assert_eq!(found.packages, packages, "{line}");
    }
}

#[test]
fn the_text_depends_on_the_network() {
    for (line, with, without) in [
        (
            "Could not resolve host: x",
            "The network or the server's name could not be reached.",
            "This step tried to use the network. MOSAIC runs it without network on purpose.",
        ),
        (
            "Connection refused",
            "A service the step needs did not answer. It may not be running.",
            "This step tried to reach a service. MOSAIC runs it without network on purpose.",
        ),
    ] {
        assert_eq!(known(line, true, "exit 1").unwrap().text, with);
        assert_eq!(known(line, false, "exit 1").unwrap().text, without);
    }
}

#[test]
fn the_last_match_wins() {
    assert_eq!(cause("EAI_AGAIN\nENOSPC\ndone\n").text, DISK);
    // On one line the table's order decides.
    assert_eq!(cause("ENOSPC, then Connection refused").text, DISK);
    // A name that fails the rule leaves the line to later rows.
    let found = cause("No package 'a b' found: Connection refused");
    assert!(found.text.starts_with("A service"), "{}", found.text);
}

#[test]
fn near_misses_do_not_match() {
    let long = format!("sh: 1: {}: not found", "a".repeat(65));
    for text in [
        "npm error 404 Not Found - GET https://x/y",
        "test connection_refused_is_handled ... ok",
        "not found.txt",
        "a.c: No such file or directory",
        "a.c:1: fatal error: data.txt: No such file or directory",
        "sh: 1: $(x y): not found",
        "zsh: 1: g++: not found",
        "venv: 'x': No such file or directory",
        &long,
        "make: Makefile: No such file or directory",
        "make: makefile: No such file or directory",
        "make[1]: GNUmakefile: No such file or directory",
        "make: config.mk: No such file or directory",
        "make[x]: gcc: No such file or directory",
        "Package 'foo' not found in the registry",
        "foo: 3: bar: not found",
        "./build.sh: cmake: not found",
        "see ./build.sh: 3: cmake: not found",
        "",
    ] {
        assert_eq!(known(text, true, "exit 1"), None, "{text}");
    }
}

#[test]
fn colours_and_progress_are_removed() {
    assert_eq!(
        plain(b"\x1b[31mENOSPC\x1b[0m\n10%\r100%\n"),
        "ENOSPC\n100%\n"
    );
    assert_eq!(plain(b"a\r\nb\r\r\n"), "a\nb\n");
    assert_eq!(plain(b"\x1b]0;title\x07a\x1b(Bb\x1b]0;t\x1b\\c"), "abc");
    // An unfinished sequence takes no later line with it.
    assert_eq!(plain(b"\x1b]0;t\nENOSPC\x1b[\nx\x1b"), "\nENOSPC\nx");
    assert_eq!(plain(b"\xff\x1b\xc3\xa9"), "\u{fffd}");
}

#[test]
fn exit_137_without_a_line() {
    let found = known("working\n", true, "exit 137").unwrap();
    assert_eq!(
        found.text,
        "The step was killed, most often because memory ran out."
    );
    assert_eq!((found.line.as_str(), found.packages), ("exit 137", None));
    assert_eq!(known("ENOSPC", true, "exit 137").unwrap().text, DISK);
}

#[test]
fn a_passed_test_is_no_cause() {
    for line in [
        "\u{2713} returns 503 on connection refused (4 ms)",
        "  \u{2714} handles ENOSPC",
        "--- PASS: TestConnection refused (0.00s)",
        "tests/test_a.py::test_a[Connection refused] PASSED",
        "tests/test_a.py::test_a[Connection refused] PASSED [ 50%]",
        "test retry on connection refused ... ok",
        "test_enospc (t.T): ENOSPC... ok",
    ] {
        assert_eq!(known(line, true, "exit 1"), None, "{line}");
        let text = format!("ENOSPC\n{line}\n");
        assert_eq!(cause(&text).text, DISK, "{line}");
    }
}

#[test]
fn other_forms_of_a_missing_name() {
    for (line, name) in [
        ("make[1]: gcc: No such file or directory", "gcc"),
        ("make[12]: cmake: No such file or directory", "cmake"),
        ("./build.sh: 3: cmake: not found", "cmake"),
        ("build.sh: 3: cmake: not found", "cmake"),
        ("./build.sh: line 3: cmake: command not found", "cmake"),
        ("./configure: line 52: cmake: command not found", "cmake"),
        (
            "/home/u/.venv/bin/env: \u{2018}python\u{2019}: No such file or directory",
            "python",
        ),
    ] {
        let text = format!("The program {name} is needed and was not found.");
        assert_eq!(cause(line).text, text, "{line}");
    }
    let found = cause("Package 'pq', required by 'virtual:world', not found");
    assert!(found.text.starts_with("The library pq "), "{}", found.text);
}
