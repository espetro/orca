/* Linux's Itanium ABI name for node::Start(int, char**); keeping this C avoids a libc++ dependency. */
extern int _ZN4node5StartEiPPc(int argc, char **argv);

int main(int argc, char **argv) {
  return _ZN4node5StartEiPPc(argc, argv);
}
